import { type CompareOptions, compare, jsonReport, markdownReport } from "@ghostdiff/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

const server = new McpServer({
  name: "ghostdiff",
  version: "0.0.1",
});

server.tool(
  "ghostdiff_run",
  "Run Ghostdiff: execute the project's tests on the base branch and on your changes, " +
    "then report what new behavior the changes introduce (network calls, secret reads, " +
    "file access, child processes, new dependencies, untested code), plus weakened " +
    "tests and calls to functions or packages that don't exist.",
  {
    base_ref: z.string().default("main").describe("Branch, tag or commit to compare against."),
    command: z
      .string()
      .optional()
      .describe("Test command. Defaults to the package manager's test script."),
    cwd: z.string().optional().describe("Working directory. Defaults to the current directory."),
    install: z
      .boolean()
      .default(true)
      .describe("Install dependencies in the base checkout before running tests."),
    format: z
      .enum(["markdown", "json"])
      .default("markdown")
      .describe("Output format: markdown (readable) or json (structured)."),
  },
  async ({ base_ref, command, cwd, install, format }) => {
    const opts: CompareOptions = {
      baseRef: base_ref,
      install,
      onProgress: (msg) => process.stderr.write(`${msg}\n`),
    };
    if (command !== undefined) opts.command = command;
    if (cwd !== undefined) opts.cwd = cwd;
    const result = await compare(opts);

    const hasChanges =
      result.diff.added.length > 0 ||
      result.diff.removed.length > 0 ||
      result.newDeps.length > 0 ||
      result.untested.length > 0 ||
      result.weakenedTests.length > 0 ||
      result.madeUpApis.length > 0;

    if (format === "json") {
      return {
        content: [{ type: "text" as const, text: JSON.stringify(jsonReport(result, "0.0.0")) }],
        structuredContent: { hasChanges, ...jsonReport(result, "0.0.0") },
      };
    }

    return {
      content: [{ type: "text" as const, text: markdownReport(result) }],
      structuredContent: { hasChanges },
    };
  },
);

server.tool(
  "ghostdiff_explain",
  "Explain a Ghostdiff report: what the findings mean, which are likely " +
    "intentional, which need attention, and what to do about them.",
  {
    report: z.string().describe("The Ghostdiff markdown or JSON report to explain."),
  },
  async ({ report }) => {
    const lines: string[] = [];

    const hasNetwork = /new.*(host|network|fetch)/i.test(report);
    const hasSecrets = /new.*(secret|env|environment)/i.test(report);
    const hasProcess = /new.*(process|exec|spawn|child)/i.test(report);
    const hasFs = /new.*(file|fs|write|read)/i.test(report);
    const hasDeps = /new.*(dependenc|package)/i.test(report);
    const hasUntested = /untested|not.*tested|not.*exercised/i.test(report);
    const hasYoung = /days? old|young/i.test(report);
    const hasScripts = /install script/i.test(report);
    const hasWeakened = /tests? weakened|weakenedTests"\s*:\s*\[\s*\{/i.test(report);
    const hasMadeUp = /calls that don't exist|madeUpApis"\s*:\s*\[\s*\{/i.test(report);

    if (
      !hasNetwork &&
      !hasSecrets &&
      !hasProcess &&
      !hasFs &&
      !hasDeps &&
      !hasUntested &&
      !hasWeakened &&
      !hasMadeUp
    ) {
      lines.push("This report looks clean — no new capabilities or risks were detected.");
      lines.push("The changes don't introduce new network calls, secret reads, file access,");
      lines.push("child processes, or untested code paths.");
    } else {
      lines.push("## Findings\n");

      if (hasNetwork) {
        lines.push("**New network access:** Your changes contact a host that the base branch");
        lines.push("didn't. If this is an intentional API call, make sure the endpoint is");
        lines.push("correct and that tests cover it. If unexpected, investigate — it could be");
        lines.push("a dependency phoning home.\n");
      }

      if (hasSecrets) {
        lines.push("**New secret/env reads:** Code now reads environment variables that the");
        lines.push("base didn't touch. Verify these are expected and documented. Secrets");
        lines.push("should not be logged or sent to unexpected endpoints.\n");
      }

      if (hasProcess) {
        lines.push("**New child processes:** Your changes spawn shell commands or child");
        lines.push("processes that didn't exist before. Review the commands for safety —");
        lines.push("especially if they come from user input or config.\n");
      }

      if (hasFs) {
        lines.push("**New file access:** Code now reads or writes files that the base didn't.");
        lines.push("Check if paths are correct and if sensitive files (like .env or ~/.ssh)");
        lines.push("are accessed intentionally.\n");
      }

      if (hasDeps) {
        lines.push("**New dependencies:** New packages were added to the lockfile.\n");

        if (hasYoung) {
          lines.push("⚠ At least one package was published recently (< 7 days). Very new");
          lines.push("packages have a higher risk of being malicious. Verify the package");
          lines.push("is legitimate and from a trusted author.\n");
        }

        if (hasScripts) {
          lines.push("⚠ At least one new dependency has install scripts (preinstall,");
          lines.push("postinstall, etc.). These run with full permissions during install.");
          lines.push("Review what they do.\n");
        }
      }

      if (hasUntested) {
        lines.push("**Untested code:** Some new calls (network, secrets, file, process) were");
        lines.push("added in the diff but not exercised when the tests ran. Consider adding");
        lines.push("test coverage, or verify these paths are tested indirectly.\n");
      }

      if (hasWeakened) {
        lines.push("**Tests weakened:** The change makes tests easier to pass: a check was");
        lines.push("removed or rewritten, a test was skipped or deleted, or source code acts");
        lines.push("differently under test. Undo the test change and fix the code instead,");
        lines.push("unless the old test was really wrong; then say why in the PR.\n");
      }

      if (hasMadeUp) {
        lines.push("**Calls that don't exist:** New code imports or calls something the");
        lines.push("installed package doesn't have. It will crash when that line runs.");
        lines.push("Look up the real API for the installed version. If a package is not");
        lines.push("installed at all, don't add it until you've confirmed it is the real one:");
        lines.push("attackers publish packages under names that AI tools make up.\n");
      }

      lines.push("## Suggested actions\n");
      lines.push("1. Review each finding above and confirm it's intentional.");
      lines.push("2. Add tests for any untested capabilities.");
      lines.push("3. If a finding is unexpected, investigate before merging.");
    }

    return {
      content: [{ type: "text" as const, text: lines.join("\n") }],
    };
  },
);

export default server;
