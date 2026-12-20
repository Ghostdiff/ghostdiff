import { execFile, spawn } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { findMadeUpApis } from "./apis.js";
import { type CodeFinding, readChanges } from "./changes.js";
import { checkNewDeps, type DepFinding } from "./deps.js";
import { type CapabilityDiff, diffEvents } from "./diff.js";
import type { CapabilityEvent } from "./events.js";
import { findUntested, type UntestedCall } from "./untested.js";
import { watch } from "./watch.js";
import { findWeakenedTests } from "./weakened.js";

const run = promisify(execFile);

async function git(args: string[], cwd: string): Promise<string> {
  const { stdout } = await run("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}

/** The commit `ref` names; `main` also finds `origin/main`, as in a fresh CI clone. */
async function resolveRef(ref: string, cwd: string): Promise<string> {
  for (const candidate of [ref, `origin/${ref}`]) {
    try {
      return await git(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], cwd);
    } catch {
      // try the next one
    }
  }
  throw new Error(`Can't find "${ref}" in this repository. Try a branch name or commit.`);
}

type PackageManager = "pnpm" | "yarn" | "bun" | "npm";

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    return JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}

/** Finds the package manager from the lockfile, walking up to the repository root. */
export function detectPackageManager(dir: string, root: string): PackageManager {
  for (let at = dir; ; at = path.dirname(at)) {
    if (existsSync(path.join(at, "pnpm-lock.yaml"))) return "pnpm";
    if (existsSync(path.join(at, "yarn.lock"))) return "yarn";
    if (existsSync(path.join(at, "bun.lock")) || existsSync(path.join(at, "bun.lockb")))
      return "bun";
    if (existsSync(path.join(at, "package-lock.json"))) return "npm";
    if (at === root || path.dirname(at) === at) break;
  }
  const declared = readJson(path.join(root, "package.json"))?.packageManager;
  const name = typeof declared === "string" ? declared.split("@")[0] : undefined;
  return name === "pnpm" || name === "yarn" || name === "bun" ? name : "npm";
}

/** The clean-install command for a checkout, or undefined when there is nothing to install. */
export function installCommand(root: string, pm: PackageManager): string | undefined {
  const pkg = readJson(path.join(root, "package.json"));
  const hasLockfile = ["pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package-lock.json"]
    .map((f) => path.join(root, f))
    .some((f) => existsSync(f));
  const hasDeps = ["dependencies", "devDependencies", "optionalDependencies"].some(
    (k) => pkg?.[k] && Object.keys(pkg[k] as object).length > 0,
  );
  if (!hasLockfile && !hasDeps) return undefined;
  if (!hasLockfile) return `${pm} install`;
  switch (pm) {
    case "pnpm":
      return "pnpm install --frozen-lockfile";
    case "yarn":
      return existsSync(path.join(root, ".yarnrc.yml"))
        ? "yarn install --immutable"
        : "yarn install --frozen-lockfile";
    case "bun":
      return "bun install --frozen-lockfile";
    default:
      return "npm ci";
  }
}

function shell(command: string, cwd: string): Promise<{ code: number; output: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, { cwd, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk: Buffer) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}

export interface CompareOptions {
  /** Branch, tag or commit to compare against, e.g. `main`. */
  baseRef: string;
  /** Command that runs the tests. Default: `<package manager> test`. */
  command?: string;
  /** Folder inside the repository to run the command in. Default: the current folder. */
  cwd?: string;
  /** Install dependencies in the base checkout. Default: true. */
  install?: boolean;
  /** Progress messages, e.g. to print to stderr. */
  onProgress?: (message: string) => void;
}

export interface RunSide {
  label: string;
  exitCode: number;
  events: CapabilityEvent[];
  output: string;
}

export interface CompareResult {
  baseRef: string;
  baseCommit: string;
  command: string;
  base: RunSide;
  head: RunSide;
  diff: CapabilityDiff;
  newDeps: DepFinding[];
  untested: UntestedCall[];
  /** Changes that make tests pass without making the code right. */
  weakenedTests: CodeFinding[];
  /** Calls to functions and packages that don't exist in the installed versions. */
  madeUpApis: CodeFinding[];
}

/**
 * Runs the tests twice under the watcher: on `baseRef` (checked out into a temporary
 * folder) and on the current checkout, uncommitted changes included. Returns what
 * changed.
 */
export async function compare(options: CompareOptions): Promise<CompareResult> {
  const progress = options.onProgress ?? (() => {});
  const cwd = realpathSync(options.cwd ?? process.cwd());
  const root = realpathSync(await git(["rev-parse", "--show-toplevel"], cwd));
  const subdir = path.relative(root, cwd);
  const baseCommit = await resolveRef(options.baseRef, root);
  const pm = detectPackageManager(cwd, root);
  const command = options.command ?? `${pm} test`;

  const worktree = await mkdtemp(path.join(os.tmpdir(), "ghostdiff-base-"));
  try {
    progress(`Checking out ${options.baseRef} (${baseCommit.slice(0, 7)}) in a temporary folder…`);
    await git(["worktree", "add", "--detach", "--force", worktree, baseCommit], root);
    const baseCwd = path.join(worktree, subdir);

    const install = options.install === false ? undefined : installCommand(worktree, pm);
    if (install) {
      progress(`Installing dependencies for ${options.baseRef} (${install})…`);
      const result = await shell(install, worktree);
      if (result.code !== 0) {
        throw new Error(
          `"${install}" failed on ${options.baseRef}:\n${result.output.slice(-2000)}`,
        );
      }
    }

    progress(`Running "${command}" on ${options.baseRef}…`);
    const base = await watch(command, { cwd: baseCwd, root: worktree, stdio: "pipe" });
    progress(`Running "${command}" on your changes…`);
    const head = await watch(command, { cwd, root, stdio: "pipe" });

    progress("Checking dependencies, untested code, tests and API calls…");
    const changes = await readChanges(root, baseCommit);
    const [newDeps, untested, madeUpApis] = await Promise.all([
      checkNewDeps(worktree, root, pm),
      findUntested(root, baseCommit, head.events),
      findMadeUpApis(root, changes),
    ]);

    return {
      baseRef: options.baseRef,
      baseCommit,
      command,
      base: { label: options.baseRef, ...base },
      head: { label: "your changes", ...head },
      diff: diffEvents(base.events, head.events),
      newDeps,
      untested,
      weakenedTests: findWeakenedTests(changes),
      madeUpApis,
    };
  } finally {
    await git(["worktree", "remove", "--force", worktree], root).catch(() => {});
    await rm(worktree, { recursive: true, force: true });
    await git(["worktree", "prune"], root).catch(() => {});
  }
}
