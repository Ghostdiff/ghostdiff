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
