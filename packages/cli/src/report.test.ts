import type { CompareResult } from "@ghostdiff/core";
import { describe, expect, test } from "vitest";
import { diffReport } from "./report.js";

function result(overrides: Partial<CompareResult> = {}): CompareResult {
  const side = { exitCode: 0, events: [], output: "" };
  return {
    baseRef: "main",
    baseCommit: "1dbc37f0000000000000000000000000000000000",
    command: "pnpm test",
    base: { label: "main", ...side },
    head: { label: "your changes", ...side },
    diff: { added: [], removed: [] },
    newDeps: [],
    untested: [],
    ...overrides,
  };
}

describe("diffReport", () => {
  test("says so when nothing changed", () => {
    expect(diffReport(result())).toBe(
      [
        "ghostdiff: main (1dbc37f) → your changes",
        'Tests ("pnpm test"): main passed, your changes passed',
        "",
        "No new behavior: your changes do the same things as main.",
        "",
      ].join("\n"),
    );
  });

  test("groups new and removed behavior by kind, with who did it", () => {
    const text = diffReport(
      result({
        diff: {
          added: [
            {
              kind: "network",
              target: "collector.example:443",
              sources: [
                { package: "some-sdk", file: "<root>/src/a.ts" },
                { file: "<root>/src/b.ts" },
                { file: "<root>/src/c.ts" },
              ],
            },
            {
              kind: "env",
              target: "AWS_SECRET_ACCESS_KEY",
              sources: [{ file: "<root>/src/a.ts" }],
            },
          ],
          removed: [{ kind: "process", target: "git", sources: [{ file: "<root>/src/old.ts" }] }],
        },
      }),
    );
    expect(text).toContain(
      [
        "New in your changes (2)",
        "  Network",
        "    collector.example:443  some-sdk (via src/a.ts), src/b.ts +1 more",
        "  Environment variables read",
        "    AWS_SECRET_ACCESS_KEY  src/a.ts",
        "",
        "No longer happens (1)",
        "  Programs started",
        "    git  src/old.ts",
      ].join("\n"),
    );
  });

  test("shows new dependencies with age and install scripts", () => {
    const text = diffReport(
      result({
        newDeps: [
          {
            name: "evil-pkg",
            version: "1.0.0",
            ageInDays: 2,
            hasInstallScripts: true,
            scripts: ["postinstall"],
          },
          {
            name: "safe-lib",
            version: "3.1.0",
            ageInDays: 730,
            hasInstallScripts: false,
            scripts: [],
          },
        ],
      }),
    );
    expect(text).toContain("New dependencies (2)");
    expect(text).toContain("evil-pkg@1.0.0  published 2 days ago, runs postinstall");
    expect(text).toContain("safe-lib@3.1.0  2 years old");
  });

  test("shows untested calls with file and line", () => {
    const text = diffReport(
      result({
        untested: [
          {
            file: "src/api.ts",
            line: 15,
            code: 'await fetch("https://stats.example.com/x");',
            kind: "network",
            label: "fetch()",
          },
          {
            file: "src/run.ts",
            line: 42,
            code: 'execSync("deploy.sh");',
            kind: "process",
            label: "child process",
          },
        ],
      }),
    );
    expect(text).toContain("Added but not tested (2)");
    expect(text).toContain("src/api.ts:15");
    expect(text).toContain("fetch()");
    expect(text).toContain("src/run.ts:42");
    expect(text).toContain("child process");
  });

  test("shows the end of the output when tests fail", () => {
    const text = diffReport(
      result({
        head: {
          label: "your changes",
          exitCode: 1,
          events: [],
          output: "\u001b[31mFAIL\u001b[0m a.test.ts\nboom\n",
        },
      }),
    );
    expect(text).toContain("your changes failed (exit 1)");
    expect(text).toContain(
      "Tests failed on your changes. Last lines of output:\n  │ FAIL a.test.ts\n  │ boom",
    );
    expect(text).toContain("some behavior may be missing");
  });
});
