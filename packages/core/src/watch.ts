import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { type CapabilityEvent, capabilityKey } from "./events.js";

/** URL of the preload script; falls back to the built copy when running from source. */
export function preloadUrl(): string {
  const beside = new URL("./preload.js", import.meta.url);
  if (existsSync(fileURLToPath(beside))) return beside.href;
  return new URL("../dist/preload.js", import.meta.url).href;
}

/** Environment that makes every Node process started with it record into `outDir`. */
export function watcherEnv(
  outDir: string,
  root: string,
  base: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const flag = `--import=${preloadUrl()}`;
  return {
    ...base,
    NODE_OPTIONS: `${base.NODE_OPTIONS ?? ""} ${flag}`.trim(),
    GHOSTDIFF_OUT: outDir,
    GHOSTDIFF_ROOT: root,
  };
}

/** Reads everything recorded in `outDir`: one entry per event, sorted. */
export async function readEvents(outDir: string): Promise<CapabilityEvent[]> {
  const files = (await readdir(outDir).catch(() => [])).filter((f) => f.endsWith(".ndjson"));
  const byKey = new Map<string, CapabilityEvent>();
  for (const file of files) {
    const text = await readFile(path.join(outDir, file), "utf8");
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        const event = JSON.parse(line) as CapabilityEvent;
        byKey.set(capabilityKey(event), event);
      } catch {
        // A process killed mid-write leaves half a line; skip it.
      }
    }
  }
  return [...byKey.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([, e]) => e);
}

export interface WatchOptions {
  /** Folder to run in. Default: the current folder. */
  cwd?: string;
  /** Project root, used to name files `<root>/…`. Default: `cwd`. */
  root?: string;
  /** Environment for the command. Default: this process's. */
  env?: NodeJS.ProcessEnv;
  /** Pass the command's output through (default) or hide it. */
  stdio?: "inherit" | "ignore" | "pipe";
}

export interface WatchResult {
  exitCode: number;
  events: CapabilityEvent[];
  /** Combined output, when `stdio` is `"pipe"`. */
  output: string;
}

/** Runs a command (through the shell) with the watcher in every Node process it starts. */
export async function watch(command: string, options: WatchOptions = {}): Promise<WatchResult> {
  const cwd = options.cwd ?? process.cwd();
  const outDir = await mkdtemp(path.join(os.tmpdir(), "ghostdiff-"));
  try {
    const env = watcherEnv(outDir, options.root ?? cwd, options.env);
    const child = spawn(command, { cwd, env, shell: true, stdio: options.stdio ?? "inherit" });
    let output = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      output += chunk;
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      output += chunk;
    });
    const exitCode = await new Promise<number>((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolve(code ?? 1));
    });
    return { exitCode, events: await readEvents(outDir), output };
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}
