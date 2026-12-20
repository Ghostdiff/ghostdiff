import { parseArgs } from "node:util";
import { compare, jsonReport, markdownReport, sarifReport, watch } from "@ghostdiff/core";
import pkg from "../package.json" with { type: "json" };
import { diffReport, summarize } from "./report.js";

export { summarize };

const HELP = `ghostdiff ${pkg.version}
See the changes your diff doesn't show.

Usage:
  ghostdiff diff <base-ref> [-- <command>]
      Run your tests on <base-ref> and on your changes, and show what the code
      now does that it didn't before. Default command: "<package manager> test".
  ghostdiff watch [--all] -- <command>
      Run a command (e.g. your tests) and list what its code did.

Options:
  --json          Print the result as JSON (stable schema)
  --markdown      Print the result as Markdown (same as PR comments)
  --sarif         Print the result as SARIF (for code scanning tools)
  --no-install    diff: don't install dependencies in the <base-ref> copy
  --all           watch: also list what test tools and dependencies did on their own
  -h, --help      Show this help
  -v, --version   Show the version
`;

export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export async function run(argv: string[]): Promise<RunResult> {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: false,
    options: {
      all: { type: "boolean" },
      json: { type: "boolean" },
      markdown: { type: "boolean" },
      sarif: { type: "boolean" },
      "no-install": { type: "boolean" },
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.version) return { exitCode: 0, stdout: `${pkg.version}\n`, stderr: "" };

  const [command, ...rest] = positionals;
  if (values.help || command === undefined) return { exitCode: 0, stdout: HELP, stderr: "" };

  if (command === "diff") {
    const [baseRef, ...testCommand] = rest;
    if (baseRef === undefined) {
      return {
        exitCode: 1,
        stdout: "",
        stderr: "Usage: ghostdiff diff <base-ref> [-- <command>]\n",
      };
    }
    try {
      const result = await compare({
        baseRef,
        ...(testCommand.length > 0 ? { command: testCommand.join(" ") } : {}),
        install: values["no-install"] !== true,
        onProgress: (message) => process.stderr.write(`${message}\n`),
      });
      let stdout: string;
      if (values.json) stdout = `${JSON.stringify(jsonReport(result, pkg.version), null, 2)}\n`;
      else if (values.markdown) stdout = `${markdownReport(result)}\n`;
      else if (values.sarif)
        stdout = `${JSON.stringify(sarifReport(result, pkg.version), null, 2)}\n`;
      else stdout = diffReport(result);
      return { exitCode: 0, stdout, stderr: "" };
    } catch (error) {
      return { exitCode: 2, stdout: "", stderr: `ghostdiff: ${(error as Error).message}\n` };
    }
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
