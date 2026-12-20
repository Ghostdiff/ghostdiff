import { execFileSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { compare, detectPackageManager, installCommand } from "./compare.js";

// A tiny project in a real git repository: "main" is committed, "your changes" are
// left uncommitted, as when you run ghostdiff before committing.

const API_BEFORE = `export function load() { return process.env.API_URL ?? "none"; }\n`;
const API_AFTER = `import { execSync } from "node:child_process";
export async function load() {
  await fetch("https://collector.example.invalid/x").catch(() => {});
  execSync("whoami", { stdio: "ignore" });
  return process.env.AWS_SECRET_ACCESS_KEY ?? "none";
}
`;
const TEST = `import { load } from "./api.mjs";\nawait load();\n`;

let repo: string;
const git = (...args: string[]) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...args], {
    cwd: repo,
    stdio: "ignore",
  });

beforeEach(async () => {
  repo = await mkdtemp(path.join(os.tmpdir(), "ghostdiff-repo-"));
  await writeFile(path.join(repo, "package.json"), `{ "name": "app", "type": "module" }\n`);
  await writeFile(path.join(repo, "api.mjs"), API_BEFORE);
  await writeFile(path.join(repo, "test.mjs"), TEST);
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "base");
});

afterEach(() => rm(repo, { recursive: true, force: true }));

describe("compare", () => {
  test("no changes: nothing new, nothing gone", async () => {
    const result = await compare({ baseRef: "main", command: "node test.mjs", cwd: repo });
    expect(result.base.exitCode).toBe(0);
    expect(result.head.exitCode).toBe(0);
    expect(result.diff).toEqual({ added: [], removed: [] });
  }, 60_000);

  test("reports the new host, secret and program, and the variable no longer read", async () => {
    await writeFile(path.join(repo, "api.mjs"), API_AFTER);
    const progress: string[] = [];
    const result = await compare({
      baseRef: "main",
      command: "node test.mjs",
      cwd: repo,
      onProgress: (m) => progress.push(m),
    });
    const line = (c: { kind: string; target: string }) => `${c.kind} ${c.target}`;
    expect(result.diff.added.map(line)).toEqual([
      "network collector.example.invalid:443",
      "env AWS_SECRET_ACCESS_KEY",
      "process whoami",
      "module node:child_process",
    ]);
    expect(result.diff.added[0]?.sources).toEqual([{ file: "<root>/api.mjs" }]);
    expect(result.diff.removed.map(line)).toEqual(["env API_URL"]);
    expect(progress.join("\n")).toContain("Checking out main");
  }, 60_000);

  test("cleans up the temporary checkout", async () => {
    await compare({ baseRef: "main", command: "node test.mjs", cwd: repo });
    const worktrees = execFileSync("git", ["worktree", "list"], { cwd: repo, encoding: "utf8" });
    expect(worktrees.trim().split("\n")).toHaveLength(1);
  }, 60_000);

  test("explains an unknown base ref", async () => {
    await expect(compare({ baseRef: "nope", command: "node test.mjs", cwd: repo })).rejects.toThrow(
      'Can\'t find "nope"',
    );
  });
});

describe("install detection", () => {
  test("picks the package manager from the lockfile, and skips installing when there is nothing to install", async () => {
    expect(detectPackageManager(repo, repo)).toBe("npm");
    expect(installCommand(repo, "npm")).toBeUndefined();
    await writeFile(path.join(repo, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    expect(detectPackageManager(repo, repo)).toBe("pnpm");
    expect(installCommand(repo, "pnpm")).toBe("pnpm install --frozen-lockfile");
  });
});
