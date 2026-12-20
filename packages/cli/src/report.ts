import type {
  CapabilityEvent,
  CapabilityKind,
  CodeFinding,
  CompareResult,
  RunSide,
} from "@ghostdiff/core";

export const SECTIONS: [CapabilityKind, string][] = [
  ["network", "Network"],
  ["env", "Environment variables read"],
  ["fs.read", "Sensitive files read"],
  ["fs.write", "Files written"],
  ["process", "Programs started"],
  ["module", "Packages loaded"],
];

export const shorten = (text: string) => text.replace(/^<root>\//, "");

export function who(source: CapabilityEvent["source"]): string {
  const { file, package: pkgName } = source;
  if (pkgName && file) return `${pkgName} (via ${shorten(file)})`;
  return pkgName ?? (file ? shorten(file) : "unknown");
}

/** Plain-text summary: one section per kind, one line per thing, and who did it. */
export function summarize(events: CapabilityEvent[], all: boolean): string {
  // Without --all: only what project code did, directly or through a dependency.
  const shown = events.filter(
    (e) =>
      all ||
      (e.source.file !== undefined && !(e.kind === "module" && e.target.startsWith("node:"))),
  );
  const lines: string[] = [];
  for (const [kind, title] of SECTIONS) {
    const rows = shown.filter((e) => e.kind === kind);
    if (rows.length === 0) continue;
    const width = Math.min(48, Math.max(...rows.map((e) => shorten(e.target).length)));
    lines.push(`${title} (${rows.length})`);
    for (const e of rows) lines.push(`  ${shorten(e.target).padEnd(width)}  ${who(e.source)}`);
    lines.push("");
  }
  if (lines.length === 0) lines.push("Your code did nothing worth reporting.", "");
  const hidden = events.length - shown.length;
  if (hidden > 0) {
    lines.push(
      `${hidden} more from test tools, dependencies and Node built-ins (--all to list them).`,
    );
  }
  return `${lines.join("\n")}\n`;
}

function status(side: RunSide): string {
  return side.exitCode === 0 ? "passed" : `failed (exit ${side.exitCode})`;
}

const MAX_SOURCES = 2;

// biome-ignore lint/suspicious/noControlCharactersInRegex: matching terminal color codes
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;

function lastLines(output: string, count: number): string[] {
  const lines = output
    .replace(ANSI, "")
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean);
  return lines.slice(-count);
}

/** The diff for a terminal: what is new, what is gone, and whether the tests passed. */
export function diffReport(result: CompareResult): string {
  const { diff, base, head } = result;
  const lines = [
    `ghostdiff: ${result.baseRef} (${result.baseCommit.slice(0, 7)}) → your changes`,
    `Tests ("${result.command}"): ${base.label} ${status(base)}, ${head.label} ${status(head)}`,
    "",
  ];

  const section = (title: string, list: typeof diff.added) => {
    lines.push(`${title} (${list.length})`);
    for (const [kind, heading] of SECTIONS) {
      const rows = list.filter((c) => c.kind === kind);
      if (rows.length === 0) continue;
      lines.push(`  ${heading}`);
      const width = Math.min(44, Math.max(...rows.map((c) => shorten(c.target).length)));
      for (const c of rows) {
        const sources = c.sources.slice(0, MAX_SOURCES).map(who).join(", ");
        const more =
          c.sources.length > MAX_SOURCES ? ` +${c.sources.length - MAX_SOURCES} more` : "";
        lines.push(`    ${shorten(c.target).padEnd(width)}  ${sources}${more}`);
      }
    }
    lines.push("");
  };

  if (diff.added.length === 0 && diff.removed.length === 0) {
    lines.push(`No new behavior: your changes do the same things as ${result.baseRef}.`, "");
  } else {
    if (diff.added.length > 0) section("New in your changes", diff.added);
    if (diff.removed.length > 0) section("No longer happens", diff.removed);
  }
  if (result.newDeps.length > 0) {
    lines.push(`New dependencies (${result.newDeps.length})`);
    for (const dep of result.newDeps) {
      const flags: string[] = [];
      if (dep.ageInDays !== undefined && dep.ageInDays < 7)
        flags.push(`published ${dep.ageInDays} days ago`);
      else if (dep.ageInDays !== undefined)
        flags.push(
          dep.ageInDays < 365
            ? `${Math.floor(dep.ageInDays / 30)} months old`
            : `${Math.floor(dep.ageInDays / 365)} years old`,
        );
      if (dep.hasInstallScripts) flags.push(`runs ${dep.scripts.join(", ")}`);
      const note = flags.length > 0 ? `  ${flags.join(", ")}` : "";
      lines.push(`  ${dep.name}@${dep.version}${note}`);
    }
    lines.push("");
  }

  if (result.untested.length > 0) {
    lines.push(`Added but not tested (${result.untested.length})`);
    const width = Math.min(
      44,
      Math.max(...result.untested.map((u) => `${shorten(u.file)}:${u.line}`.length)),
    );
    for (const u of result.untested) {
      lines.push(`  ${`${shorten(u.file)}:${u.line}`.padEnd(width)}  ${u.label}`);
    }
    lines.push("");
  }

  const findings = (title: string, list: CodeFinding[]) => {
    if (list.length === 0) return;
    lines.push(`${title} (${list.length})`);
    for (const f of list) {
      const at = f.line === undefined ? f.file : `${f.file}:${f.line}`;
      lines.push(`  ${f.severity === "high" ? "!" : "-"} ${at}  ${f.message}`);
      if (f.code) lines.push(`      ${f.code}`);
    }
    lines.push("");
  };
  findings("Tests weakened", result.weakenedTests);
  findings("Calls that don't exist", result.madeUpApis);

  for (const side of [base, head]) {
    if (side.exitCode === 0) continue;
    lines.push(`Tests failed on ${side.label}. Last lines of output:`);
    for (const line of lastLines(side.output, 12)) lines.push(`  │ ${line}`);
    lines.push("");
  }
  if (base.exitCode !== 0 || head.exitCode !== 0) {
    lines.push(
      "Note: tests that fail stop early, so some behavior may be missing from this report.",
      "",
    );
  }
  return lines.join("\n");
}
