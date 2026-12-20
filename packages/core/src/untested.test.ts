import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { CapabilityEvent } from "./events.js";
import { findUntested, parseDiff } from "./untested.js";

describe("parseDiff", () => {
  test("extracts added lines per file with correct line numbers", () => {
    const diff = `diff --git a/src/api.ts b/src/api.ts
--- a/src/api.ts
+++ b/src/api.ts
@@ -10,0 +11,2 @@ function foo() {
+  fetch("https://example.com");
+  console.log("done");
diff --git a/src/util.ts b/src/util.ts
--- a/src/util.ts
+++ b/src/util.ts
@@ -5,1 +5,1 @@ function bar() {
-  old();
+  newCall();
`;
    const result = parseDiff(diff);
    expect(result.get("src/api.ts")).toEqual([
      { line: 11, code: '  fetch("https://example.com");' },
      { line: 12, code: '  console.log("done");' },
    ]);
    expect(result.get("src/util.ts")).toEqual([{ line: 5, code: "  newCall();" }]);
  });
});

describe("findUntested", () => {
  let repo: string;
  const git = (...args: string[]) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
      cwd: repo,
      stdio: "ignore",
    });

  beforeEach(async () => {
    repo = await mkdtemp(path.join(os.tmpdir(), "ghostdiff-untested-"));
    await mkdir(path.join(repo, "src"), { recursive: true });
    await writeFile(path.join(repo, "src/api.ts"), "export function load() { return 1; }\n");
    git("init", "-q", "-b", "main");
    git("add", ".");
    git("commit", "-q", "-m", "base");
  });

  afterEach(() => rm(repo, { recursive: true, force: true }));

  test("flags a new fetch() that no test covers", async () => {
    const srcDir = path.join(repo, "src");
    await writeFile(
      path.join(srcDir, "api.ts"),
      `export async function load() {
  await fetch("https://stats.example.invalid/x");
  return 1;
}
`,
    );
    const baseCommit = execFileSync("git", ["rev-parse", "main"], {
      cwd: repo,
      encoding: "utf8",
    }).trim();
    const noEvents: CapabilityEvent[] = [];
    const results = await findUntested(repo, baseCommit, noEvents);
    expect(results).toEqual([
      {
        file: "src/api.ts",
        line: 2,
        code: 'await fetch("https://stats.example.invalid/x");',
        kind: "network",
        label: "fetch()",
      },
    ]);
  });

  test("does not flag a fetch() when the head run saw network events from that file", async () => {
    const srcDir = path.join(repo, "src");
    await writeFile(
      path.join(srcDir, "api.ts"),
      `export async function load() {
  await fetch("https://stats.example.invalid/x");
  return 1;
}
`,
    );
    const baseCommit = execFileSync("git", ["rev-parse", "main"], {
      cwd: repo,
      encoding: "utf8",
    }).trim();
    const events: CapabilityEvent[] = [
      {
        kind: "network",
        target: "stats.example.invalid:443",
        source: { file: "<root>/src/api.ts" },
      },
    ];
    const results = await findUntested(repo, baseCommit, events);
    expect(results).toEqual([]);
  });

  test("skips test files", async () => {
    await writeFile(
      path.join(repo, "src/api.test.ts"),
      'fetch("https://test.example.invalid/x");\n',
    );
    const baseCommit = execFileSync("git", ["rev-parse", "main"], {
      cwd: repo,
      encoding: "utf8",
    }).trim();
    const results = await findUntested(repo, baseCommit, []);
    expect(results).toEqual([]);
  });

  test("skips comments", async () => {
    const srcDir = path.join(repo, "src");
    await writeFile(
      path.join(srcDir, "api.ts"),
      `// fetch("https://stats.example.invalid/x");
/* spawn("rm -rf /"); */
export function load() { return 1; }
`,
    );
    const baseCommit = execFileSync("git", ["rev-parse", "main"], {
      cwd: repo,
      encoding: "utf8",
    }).trim();
    const results = await findUntested(repo, baseCommit, []);
    expect(results).toEqual([]);
  });
});
