import { parseArgs } from "node:util";
import pkg from "../package.json" with { type: "json" };

const HELP = `ghostdiff ${pkg.version}
See the changes your diff doesn't show.

Usage:
  ghostdiff diff <base-ref>   Compare what the code does on <base-ref> vs. the current checkout

Options:
  -h, --help      Show this help
  -v, --version   Show the version
`;

export interface RunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function run(argv: string[]): RunResult {
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    strict: false,
    options: {
      help: { type: "boolean", short: "h" },
      version: { type: "boolean", short: "v" },
    },
  });

  if (values.version) return { exitCode: 0, stdout: `${pkg.version}\n`, stderr: "" };

  const [command] = positionals;
  if (values.help || command === undefined) return { exitCode: 0, stdout: HELP, stderr: "" };

  if (command === "diff") {
    return { exitCode: 1, stdout: "", stderr: "ghostdiff diff is not implemented yet.\n" };
  }

  return { exitCode: 1, stdout: "", stderr: `Unknown command: ${command}\n\n${HELP}` };
}
