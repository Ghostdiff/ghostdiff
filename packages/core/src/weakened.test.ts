import { describe, expect, test } from "vitest";
import { type FileChange, parseChanges } from "./changes.js";
import { findWeakenedTests } from "./weakened.js";

function change(file: string, removed: string[], added: string[], status?: FileChange["status"]) {
  return {
    file,
    status: status ?? "modified",
    hunks: [
      {
        newStart: 10,
        removed: removed.map((code, i) => ({ line: 10 + i, code })),
        added: added.map((code, i) => ({ line: 10 + i, code })),
      },
    ],
  } satisfies FileChange;
}

const srcChange = change("src/math.ts", ["  return a + b;"], ["  return a + b + 1;"]);

describe("parseChanges", () => {
  test("reads added and removed lines, new and deleted files", () => {
    const out = parseChanges(`diff --git a/src/a.ts b/src/a.ts
index 1..2 100644
--- a/src/a.ts
+++ b/src/a.ts
@@ -3,2 +3 @@ x
-  expect(a).toBe(1);
---- a line that starts with dashes
+  expect(a).toBe(2);
diff --git a/old.test.ts b/old.test.ts
deleted file mode 100644
index 1..0
--- a/old.test.ts
+++ /dev/null
@@ -1 +0,0 @@
-test("x", () => {});
diff --git a/new.ts b/new.ts
new file mode 100644
--- /dev/null
+++ b/new.ts
@@ -0,0 +1 @@
+export const x = 1;
`);
    expect(out).toEqual([
      {
        file: "src/a.ts",
        status: "modified",
        hunks: [
          {
            newStart: 3,
            removed: [
              { line: 3, code: "  expect(a).toBe(1);" },
              { line: 4, code: "--- a line that starts with dashes" },
            ],
            added: [{ line: 3, code: "  expect(a).toBe(2);" }],
          },
        ],
      },
      {
        file: "old.test.ts",
        status: "deleted",
        hunks: [{ newStart: 1, removed: [{ line: 1, code: 'test("x", () => {});' }], added: [] }],
      },
      {
        file: "new.ts",
        status: "added",
        hunks: [{ newStart: 1, removed: [], added: [{ line: 1, code: "export const x = 1;" }] }],
      },
    ]);
  });
});

describe("findWeakenedTests", () => {
  test("flags a deleted test file", () => {
    const found = findWeakenedTests([change("src/math.test.ts", ["x"], [], "deleted")]);
    expect(found.map((f) => f.rule)).toEqual(["test-file-deleted"]);
  });

  test("flags removed checks", () => {
    const found = findWeakenedTests([
      change(
        "src/math.test.ts",
        ["  expect(add(1, 1)).toBe(2);", "  expect(add(2, 2)).toBe(4);"],
        ["  // no longer checked"],
      ),
    ]);
    expect(found).toEqual([
      {
        rule: "checks-removed",
        severity: "high",
        file: "src/math.test.ts",
        line: 10,
        code: "expect(add(1, 1)).toBe(2);",
        message: "2 checks removed (2 removed, 0 added).",
      },
    ]);
  });

  test("flags an expected value rewritten together with the code", () => {
    const found = findWeakenedTests([
      srcChange,
      change(
        "src/math.test.ts",
        ["  expect(add(2, 2)).toBe(4);"],
        ["  expect(add(2, 2)).toBe(5);"],
      ),
    ]);
    expect(found.map((f) => [f.rule, f.code])).toEqual([
      ["expectation-changed", "expect(add(2, 2)).toBe(5);"],
    ]);
  });

  test("does not flag a rewritten check when no source code changed", () => {
    const found = findWeakenedTests([
      change("src/math.test.ts", ["  expect(add(2, 2)).toBe(4);"], ["  expect(add(2,2)).toBe(4) "]),
    ]);
    expect(found).toEqual([]);
  });

  test("ignores style rewrites of a check", () => {
    const found = findWeakenedTests([
      srcChange,
      change(
        "src/math.test.ts",
        ["  expect(a).to.equal(4);", "  expect(load()).rejects.toThrow(/x/);"],
        ["  expect(a).toBe(4);", "  await expect(load()).rejects.toThrow(/x/);"],
      ),
    ]);
    expect(found).toEqual([]);
  });

  test("marks skips that depend on a condition as medium", () => {
    const found = findWeakenedTests([
      change("test/a.js", [], ["    if (nodeVersion < 18) this.skip()"]),
    ]);
    expect(found.map((f) => [f.rule, f.severity])).toEqual([["test-skipped-sometimes", "medium"]]);
  });

  test("flags skipped and .only tests", () => {
    const found = findWeakenedTests([
      change(
        "src/math.test.ts",
        [],
        ['test.skip("adds", () => {});', 'it.only("subtracts", () => {});', 'xit("x", () => {});'],
      ),
    ]);
    expect(found.map((f) => f.rule)).toEqual(["test-skipped", "test-only", "test-skipped"]);
  });

  test("flags source code that special-cases test runs", () => {
    const found = findWeakenedTests([
      change(
        "src/math.ts",
        [],
        [
          '  if (process.env.NODE_ENV === "test") return 4;',
          "  if (process.env.VITEST) return 4;",
          '  const mode = process.env.NODE_ENV ?? "production";',
        ],
      ),
    ]);
    expect(found.map((f) => [f.rule, f.line])).toEqual([
      ["test-special-case", 10],
      ["test-special-case", 11],
    ]);
  });

  test("flags test settings that hide tests", () => {
    const found = findWeakenedTests([
      change("vitest.config.ts", [], ['    exclude: ["src/math.test.ts"],']),
      change("package.json", [], ['    "test": "jest --passWithNoTests"']),
    ]);
    expect(found.map((f) => f.rule)).toEqual(["test-config-weakened", "test-config-weakened"]);
  });

  test("flags snapshots changed together with the code", () => {
    const found = findWeakenedTests([
      srcChange,
      change(
        "src/__snapshots__/math.test.ts.snap",
        ["exports[`x`] = `4`;"],
        ["exports[`x`] = `5`;"],
      ),
    ]);
    expect(found.map((f) => f.rule)).toEqual(["snapshot-updated"]);
  });

  test("leaves normal test changes alone", () => {
    const found = findWeakenedTests([
      srcChange,
      change(
        "src/math.test.ts",
        [],
        ['test("adds three", () => {', "  expect(add(1, 2)).toBe(3);", "});"],
      ),
      change("src/new.test.ts", [], ['test.each([1])("x", () => {});'], "added"),
    ]);
    expect(found).toEqual([]);
  });
});
