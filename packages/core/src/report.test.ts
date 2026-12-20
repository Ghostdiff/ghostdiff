import { describe, expect, test } from "vitest";
import type { CompareResult } from "./compare.js";
import { COMMENT_MARKER, jsonReport, markdownReport, sarifReport } from "./report.js";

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
    weakenedTests: [],
    madeUpApis: [],
    ...overrides,
  };
}

const weakened = {
  rule: "checks-removed",
  severity: "high" as const,
  file: "src/math.test.ts",
  line: 12,
  code: "expect(add(2, 2)).toBe(4);",
  message: "1 check removed (1 removed, 0 added).",
};
const madeUp = {
  rule: "missing-member",
  severity: "high" as const,
  file: "src/load.ts",
  line: 3,
  code: 'fs.readFileAsync("x")',
  message: '"node:fs" has no function "readFileAsync" in the installed version.',
};

describe("weakened tests and made-up calls", () => {
  test("markdown lists both, and is not 'no new behavior'", () => {
    const md = markdownReport(result({ weakenedTests: [weakened], madeUpApis: [madeUp] }));
    expect(md).toContain("### Tests weakened (1)");
    expect(md).toContain("| `src/math.test.ts:12` | **High:** 1 check removed");
    expect(md).toContain("### Calls that don't exist (1)");
    expect(md).not.toContain("No new behavior");
  });

  test("json and sarif include both", () => {
    const json = jsonReport(result({ weakenedTests: [weakened], madeUpApis: [madeUp] }), "1.0.0");
    expect(json).toMatchObject({ weakenedTests: [weakened], madeUpApis: [madeUp] });
    const sarif = sarifReport(
      result({ weakenedTests: [weakened], madeUpApis: [madeUp] }),
      "1.0.0",
    ) as { runs: { results: { ruleId: string; level: string }[] }[] };
    expect(sarif.runs[0]?.results.map((r) => [r.ruleId, r.level])).toEqual([
      ["ghostdiff/test-weakened", "error"],
      ["ghostdiff/made-up-api", "error"],
    ]);
  });
});

describe("markdownReport", () => {
  test("clean report with no changes", () => {
    const md = markdownReport(result());
    expect(md).toContain("## Ghostdiff");
    expect(md).toContain("No new behavior");
    expect(md).toContain(COMMENT_MARKER);
  });

  test("shows new capabilities in a table", () => {
    const md = markdownReport(
      result({
        diff: {
          added: [
            {
              kind: "network",
              target: "stats.example:443",
              sources: [{ file: "<root>/src/api.ts" }],
            },
            {
              kind: "env",
              target: "SECRET_KEY",
              sources: [{ file: "<root>/src/config.ts" }],
            },
          ],
          removed: [],
        },
      }),
    );
    expect(md).toContain("### New in your changes (2)");
    expect(md).toContain("`stats.example:443`");
    expect(md).toContain("`SECRET_KEY`");
    expect(md).toContain("src/api.ts");
  });

  test("shows new deps and untested calls", () => {
    const md = markdownReport(
      result({
        newDeps: [
          {
            name: "evil",
            version: "1.0.0",
            ageInDays: 2,
            hasInstallScripts: true,
            scripts: ["postinstall"],
          },
        ],
        untested: [
          { file: "src/api.ts", line: 10, code: "fetch(...)", kind: "network", label: "fetch()" },
        ],
      }),
    );
    expect(md).toContain("### New dependencies");
    expect(md).toContain("`evil@1.0.0`");
    expect(md).toContain("**2 days**");
    expect(md).toContain("`postinstall`");
    expect(md).toContain("### Added but not tested");
    expect(md).toContain("`src/api.ts:10`");
  });
});

describe("jsonReport", () => {
  test("includes schema version and tool info", () => {
    const json = jsonReport(result(), "0.1.0") as Record<string, unknown>;
    expect(json.schemaVersion).toBe(1);
    expect(json.tool).toBe("ghostdiff");
    expect(json.toolVersion).toBe("0.1.0");
    expect(json.baseRef).toBe("main");
  });
});

describe("sarifReport", () => {
  test("produces valid SARIF structure", () => {
    const sarif = sarifReport(
      result({
        diff: {
          added: [
            {
              kind: "network",
              target: "evil.example:443",
              sources: [{ file: "<root>/src/api.ts" }],
            },
          ],
          removed: [],
        },
        untested: [
          { file: "src/api.ts", line: 5, code: "fetch(...)", kind: "network", label: "fetch()" },
        ],
      }),
      "0.1.0",
    ) as { version: string; runs: { results: { ruleId: string }[] }[] };
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs).toHaveLength(1);
    const results = sarif.runs[0]?.results ?? [];
    expect(results.some((r) => r.ruleId === "ghostdiff/new-network")).toBe(true);
    expect(results.some((r) => r.ruleId === "ghostdiff/untested")).toBe(true);
  });

  test("flags young packages as errors", () => {
    const sarif = sarifReport(
      result({
        newDeps: [
          { name: "evil", version: "1.0.0", ageInDays: 1, hasInstallScripts: false, scripts: [] },
        ],
      }),
      "0.1.0",
    ) as { runs: { results: { ruleId: string; level: string }[] }[] };
    const youngDep = (sarif.runs[0]?.results ?? []).find(
      (r) => r.ruleId === "ghostdiff/new-dep-young",
    );
    expect(youngDep?.level).toBe("error");
  });
});
