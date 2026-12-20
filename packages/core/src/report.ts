import type { CodeFinding } from "./changes.js";
import type { CompareResult } from "./compare.js";
import type { Capability } from "./diff.js";
import { type CapabilityKind, REPORT_SCHEMA_VERSION } from "./events.js";

const KIND_LABEL: Record<CapabilityKind, string> = {
  network: "Network",
  env: "Secret",
  "fs.read": "File read",
  "fs.write": "File write",
  process: "Program",
  module: "Package",
};

function shorten(text: string): string {
  return text.replace(/^<root>\//, "");
}

function source(cap: Capability): string {
  const s = cap.sources[0];
  if (!s) return "";
  const from = s.package ?? (s.file ? shorten(s.file) : "");
  const extra = cap.sources.length > 1 ? ` +${cap.sources.length - 1}` : "";
  return `${from}${extra}`;
}

function testLine(base: CompareResult["base"], head: CompareResult["head"]): string {
  const icon = (s: { exitCode: number }) => (s.exitCode === 0 ? "passed" : "failed");
  return `${base.label} ${icon(base)}, ${head.label} ${icon(head)}`;
}

// ── Markdown (PR comment) ──────────────────────────────────────────

const COMMENT_MARKER = "<!-- ghostdiff -->";

function mdTable(headers: string[], rows: string[][]): string {
  const lines = [
    `| ${headers.join(" | ")} |`,
    `|${headers.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.join(" | ")} |`),
  ];
  return lines.join("\n");
}

function mdCapabilities(caps: Capability[]): string {
  return mdTable(
    ["Kind", "What", "From"],
    caps.map((c) => [KIND_LABEL[c.kind], `\`${shorten(c.target)}\``, `\`${source(c)}\``]),
  );
}

export function markdownReport(result: CompareResult): string {
  const { diff } = result;
  const lines: string[] = [
    "## Ghostdiff",
    "",
    `**${result.baseRef}** (${result.baseCommit.slice(0, 7)}) → your changes · Tests: ${testLine(result.base, result.head)}`,
    "",
  ];

  if (
    diff.added.length === 0 &&
    diff.removed.length === 0 &&
    result.newDeps.length === 0 &&
    result.untested.length === 0 &&
    result.weakenedTests.length === 0 &&
    result.madeUpApis.length === 0
  ) {
    lines.push(`No new behavior: your changes do the same things as ${result.baseRef}.`);
  } else {
    if (diff.added.length > 0) {
      lines.push(
        `### New in your changes (${diff.added.length})`,
        "",
        mdCapabilities(diff.added),
        "",
      );
    }
    if (diff.removed.length > 0) {
      lines.push(
        `### No longer happens (${diff.removed.length})`,
        "",
        mdCapabilities(diff.removed),
        "",
      );
    }
  }

  if (result.newDeps.length > 0) {
    const rows = result.newDeps.map((d) => {
      let age = "";
      if (d.ageInDays !== undefined) {
        age =
          d.ageInDays < 7
            ? `**${d.ageInDays} days**`
            : d.ageInDays < 365
              ? `${Math.floor(d.ageInDays / 30)} months`
              : `${Math.floor(d.ageInDays / 365)} years`;
      }
      const scripts = d.hasInstallScripts ? `\`${d.scripts.join("`, `")}\`` : "";
      return [`\`${d.name}@${d.version}\``, age, scripts];
    });
    lines.push(
      "### New dependencies",
      "",
      mdTable(["Package", "Age", "Install scripts"], rows),
      "",
    );
  }

  if (result.untested.length > 0) {
    const rows = result.untested.map((u) => [`\`${shorten(u.file)}:${u.line}\``, `\`${u.label}\``]);
    lines.push("### Added but not tested", "", mdTable(["File", "Call"], rows), "");
  }

  if (result.weakenedTests.length > 0) {
    lines.push(
      `### Tests weakened (${result.weakenedTests.length})`,
      "",
      mdTable(["Where", "What"], result.weakenedTests.map(mdFinding)),
      "",
    );
  }

  if (result.madeUpApis.length > 0) {
    lines.push(
      `### Calls that don't exist (${result.madeUpApis.length})`,
      "",
      mdTable(["Where", "What"], result.madeUpApis.map(mdFinding)),
      "",
    );
  }

  if (result.base.exitCode !== 0 || result.head.exitCode !== 0) {
    lines.push(
      "> **Note:** tests that fail stop early, so some behavior may be missing from this report.",
      "",
    );
  }

  lines.push(
    "---",
    `<sub>Posted by <a href="https://github.com/ghostdiff/ghostdiff">Ghostdiff</a></sub>`,
    COMMENT_MARKER,
  );

  return lines.join("\n");
}

function where(f: CodeFinding): string {
  return f.line === undefined ? f.file : `${f.file}:${f.line}`;
}

function mdFinding(f: CodeFinding): string[] {
  const message = f.message.replace(/\|/g, "\\|");
  const code = f.code ? `<br>\`${f.code.replace(/\|/g, "\\|").replace(/`/g, "'")}\`` : "";
  return [`\`${where(f)}\``, `${f.severity === "high" ? "**High:** " : ""}${message}${code}`];
}

export { COMMENT_MARKER };

// ── JSON ───────────────────────────────────────────────────────────

export function jsonReport(result: CompareResult, toolVersion: string): object {
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    tool: "ghostdiff",
    toolVersion,
    baseRef: result.baseRef,
    baseCommit: result.baseCommit,
    command: result.command,
    tests: {
      base: { label: result.base.label, exitCode: result.base.exitCode },
      head: { label: result.head.label, exitCode: result.head.exitCode },
    },
    diff: {
      added: result.diff.added.map(serializeCap),
      removed: result.diff.removed.map(serializeCap),
    },
    newDeps: result.newDeps,
    untested: result.untested,
    weakenedTests: result.weakenedTests,
    madeUpApis: result.madeUpApis,
  };
}

function serializeCap(c: Capability) {
  return { kind: c.kind, target: c.target, sources: c.sources };
}

// ── SARIF ──────────────────────────────────────────────────────────

type SarifLocation = {
  physicalLocation: {
    artifactLocation: { uri: string };
    region?: { startLine: number } | undefined;
  };
};

interface SarifResult {
  ruleId: string;
  level: "error" | "warning" | "note";
  message: { text: string };
  locations?: SarifLocation[] | undefined;
}

const SARIF_RULES = [
  { id: "ghostdiff/new-network", name: "New network connection", level: "warning" as const },
  { id: "ghostdiff/new-env", name: "New environment variable", level: "warning" as const },
  { id: "ghostdiff/new-fs-read", name: "New sensitive file read", level: "warning" as const },
  { id: "ghostdiff/new-fs-write", name: "New file write", level: "note" as const },
  { id: "ghostdiff/new-process", name: "New program started", level: "warning" as const },
  { id: "ghostdiff/new-module", name: "New module loaded", level: "note" as const },
  {
    id: "ghostdiff/new-dep-young",
    name: "New dependency published recently",
    level: "error" as const,
  },
  {
    id: "ghostdiff/new-dep-scripts",
    name: "Dependency runs install scripts",
    level: "warning" as const,
  },
  { id: "ghostdiff/untested", name: "Added but not tested", level: "warning" as const },
  { id: "ghostdiff/test-weakened", name: "Test weakened", level: "error" as const },
  { id: "ghostdiff/test-changed", name: "Test changed with the code", level: "warning" as const },
  {
    id: "ghostdiff/made-up-api",
    name: "Call to something that doesn't exist",
    level: "error" as const,
  },
];

const SARIF_RULE_MAP: Record<string, string> = {
  network: "ghostdiff/new-network",
  env: "ghostdiff/new-env",
  "fs.read": "ghostdiff/new-fs-read",
  "fs.write": "ghostdiff/new-fs-write",
  process: "ghostdiff/new-process",
  module: "ghostdiff/new-module",
};

function sarifLocation(file: string, line?: number): SarifLocation[] {
  const physical: SarifLocation["physicalLocation"] = { artifactLocation: { uri: file } };
  if (line !== undefined) physical.region = { startLine: line };
  return [{ physicalLocation: physical }];
}

export function sarifReport(result: CompareResult, toolVersion: string): object {
  const results: SarifResult[] = [];

  for (const cap of result.diff.added) {
    const ruleId = SARIF_RULE_MAP[cap.kind] ?? "ghostdiff/new-network";
    const rule = SARIF_RULES.find((r) => r.id === ruleId);
    const entry: SarifResult = {
      ruleId,
      level: rule?.level ?? "warning",
      message: { text: `New ${KIND_LABEL[cap.kind].toLowerCase()}: ${shorten(cap.target)}` },
    };
    const file = cap.sources[0]?.file;
    if (file) entry.locations = sarifLocation(shorten(file));
    results.push(entry);
  }

  for (const dep of result.newDeps) {
    if (dep.ageInDays !== undefined && dep.ageInDays < 7) {
      results.push({
        ruleId: "ghostdiff/new-dep-young",
        level: "error",
        message: { text: `${dep.name}@${dep.version} was published ${dep.ageInDays} days ago` },
      });
    }
    if (dep.hasInstallScripts) {
      results.push({
        ruleId: "ghostdiff/new-dep-scripts",
        level: "warning",
        message: { text: `${dep.name}@${dep.version} runs ${dep.scripts.join(", ")}` },
      });
    }
  }

  for (const u of result.untested) {
    const entry: SarifResult = {
      ruleId: "ghostdiff/untested",
      level: "warning",
      message: {
        text: `${u.label} added in ${shorten(u.file)}:${u.line} is not exercised by tests`,
      },
    };
    entry.locations = sarifLocation(shorten(u.file), u.line);
    results.push(entry);
  }

  for (const f of result.weakenedTests) {
    results.push({
      ruleId: f.severity === "high" ? "ghostdiff/test-weakened" : "ghostdiff/test-changed",
      level: f.severity === "high" ? "error" : "warning",
      message: { text: f.message },
      locations: sarifLocation(f.file, f.line),
    });
  }

  for (const f of result.madeUpApis) {
    results.push({
      ruleId: "ghostdiff/made-up-api",
      level: "error",
      message: { text: f.message },
      locations: sarifLocation(f.file, f.line),
    });
  }

  const usedRuleIds = new Set(results.map((r) => r.ruleId));
  const rules = SARIF_RULES.filter((r) => usedRuleIds.has(r.id)).map((r) => ({
    id: r.id,
    name: r.name,
    shortDescription: { text: r.name },
    defaultConfiguration: { level: r.level },
  }));

  return {
    $schema:
      "https://raw.githubusercontent.com/oasis-tcs/sarif-spec/main/sarif-2.1/schema/sarif-schema-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "Ghostdiff",
            version: toolVersion,
            informationUri: "https://github.com/ghostdiff/ghostdiff",
            rules,
          },
        },
        results,
      },
    ],
  };
}
