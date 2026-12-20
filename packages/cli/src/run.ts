import { parseArgs } from "node:util";
import { type CapabilityEvent, type CapabilityKind, watch } from "@ghostdiff/core";
import pkg from "../package.json" with { type: "json" };

const HELP = `ghostdiff ${pkg.version}
See the changes your diff doesn't show.

Usage:
  ghostdiff diff <base-ref>          Compare what the code does on <base-ref> vs. the current checkout
  ghostdiff watch [options] -- <command>
                                     Run a command (e.g. your tests) and list what its code did

Options:
  --all           watch: also list what test tools and dependencies did on their own
  --json          watch: print the events as JSON
  -h, --help      Show this help
  -v, --version   Show the version
`;

export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

const SECTIONS: [CapabilityKind, string][] = [
  ["network", "Network"],
  ["env", "Environment variables read"],
  ["fs.read", "Sensitive files read"],
  ["fs.write", "Files written"],
  ["process", "Programs started"],
  ["module", "Packages loaded"],
];

const shorten = (text: string) => text.replace(/^<root>\//, "");

function who(event: CapabilityEvent): string {
  const { file, package: pkgName } = event.source;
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
    for (const e of rows) lines.push(`  ${shorten(e.target).padEnd(width)}  ${who(e)}`);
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

export async function run(argv: string[]): Promise<RunResult> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: false,
    options: {
      all: { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.version) return { exitCode: 0, stdout: `${pkg.version}\n`, stderr: "" };

  const [command, ...rest] = positionals;
  if (values.help || command === undefined) return { exitCode: 0, stdout: HELP, stderr: "" };

  if (command === "diff") {
    return { exitCode: 1, stdout: "", stderr: "ghostdiff diff is not implemented yet.\n" };
  }

  if (command === "watch") {
    if (rest.length === 0) {
      return { exitCode: 1, stdout: "", stderr: "Usage: ghostdiff watch -- <command>\n" };
    }
    // The command's own output goes straight to the terminal (stderr when printing JSON).
    const result = await watch(rest.join(" "), { stdio: values.json ? "pipe" : "inherit" });
    const stdout = values.json
      ? `${JSON.stringify(result.events, null, 2)}\n`
      : `\n── ghostdiff ──\n${summarize(result.events, values.all === true)}`;
    return { exitCode: result.exitCode, stdout, stderr: values.json ? result.output : "" };
  }

  return { exitCode: 1, stdout: "", stderr: `Unknown command: ${command}\n\n${HELP}` };
}
