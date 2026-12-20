import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { threadId } from "node:worker_threads";
import { type CapabilityEvent, type CapabilityKind, capabilityKey } from "../events.js";
import { normalizePath, type PathContext, packageOf } from "../normalize.js";

// Keep our own copies: the hooks replace the public ones, and the recorder must never
// see its own writes.
const appendFileSync = fs.appendFileSync;
const mkdirSync = fs.mkdirSync;
const realpathSync = fs.realpathSync.native;

export const OUT_ENV = "GHOSTDIFF_OUT";
export const ROOT_ENV = "GHOSTDIFF_ROOT";

const SELF = fileURLToPath(import.meta.url);

function real(dir: string): string {
  try {
    return realpathSync(dir);
  } catch {
    return dir;
  }
}

export interface Recorder {
  readonly ctx: PathContext;
  readonly outDir: string;
  /** True while the watcher itself is working; hooks ignore everything then. */
  busy: boolean;
  record(kind: CapabilityKind, target: string, from?: Origin): void;
  /** Runs `fn` with hooks switched off. */
  quiet<T>(fn: () => T): T;
}

/** Who caused an event: the first stack frame outside Node and outside the watcher. */
export interface Origin {
  file?: string;
  package?: string;
}

type CallSite = NodeJS.CallSite;

/** The current stack as structured frames, whatever stack formatter the test runner set. */
export function stackFrames(skip: (...args: never[]) => unknown): CallSite[] {
  const prepare = Error.prepareStackTrace;
  const limit = Error.stackTraceLimit;
  try {
    Error.stackTraceLimit = 50;
    Error.prepareStackTrace = (_error, frames) => frames;
    const holder: { stack?: unknown } = {};
    Error.captureStackTrace(holder, skip);
    return Array.isArray(holder.stack) ? (holder.stack as CallSite[]) : [];
  } finally {
    Error.prepareStackTrace = prepare;
    Error.stackTraceLimit = limit;
  }
}

export function frameFile(frame: CallSite): string | undefined {
  let name = frame.getFileName() ?? frame.getScriptNameOrSourceURL?.() ?? undefined;
  if (!name) return undefined;
  if (name.startsWith("file://")) {
    try {
      name = fileURLToPath(name.replace(/[?#].*$/, ""));
    } catch {
      return undefined;
    }
  }
  return name.replace(/[?#].*$/, "");
}

export function isInternal(file: string): boolean {
  return file.startsWith("node:") || file.startsWith("internal/") || file === SELF;
}

export function originOf(file: string, ctx: PathContext): Origin {
  const pkg = packageOf(file);
  if (pkg) return { package: pkg };
  return { file: path.isAbsolute(file) ? normalizePath(file, ctx) : file };
}

/**
 * Test tools that sit between the code and Node without doing anything themselves:
 * spies wrapping `fetch`, test runners, TypeScript loaders, coverage. A request that passes
 * through `vi.spyOn(globalThis, "fetch")` still belongs to the code that made it.
 */
const PASS_THROUGH =
  /^(?:vitest|@vitest\/.+|tinyspy|vite-node|jest|jest-.+|@jest\/.+|sinon|@sinonjs\/.+|mocha|tap|@tapjs\/.+|ava|borp|c8|nyc|istanbul-.+|tsx|ts-node|@swc\/.+|@swc-node\/.+|@esbuild-kit\/.+|esbuild-register|source-map-support|@babel\/register|pirates)$/;

/**
 * Finds who caused an event. `package` is the first package on the stack, so a request
 * made inside axios belongs to axios; `file` is the first project file, so the report can
 * also say which of your files led there. Test tools are skipped unless nothing else is
 * on the stack.
 */
export function attribute(frames: readonly CallSite[], ctx: PathContext): Origin {
  const origin: Origin = {};
  let tool: string | undefined;
  for (const frame of frames) {
    const file = frameFile(frame);
    if (!file || isInternal(file)) continue;
    const here = originOf(file, ctx);
    if (here.package) {
      if (PASS_THROUGH.test(here.package)) tool ??= here.package;
      else if (!origin.package && !origin.file) origin.package = here.package;
    } else if (here.file) {
      origin.file = here.file;
      break;
    }
  }
  if (!origin.package && !origin.file && tool) origin.package = tool;
  return origin;
}

function toSource(origin: Origin): CapabilityEvent["source"] {
  const source: CapabilityEvent["source"] = {};
  if (origin.package) source.package = origin.package;
  if (origin.file) source.file = origin.file;
  return source;
}

export function createRecorder(outDir: string, root: string): Recorder {
  const tmp = [...new Set([os.tmpdir(), real(os.tmpdir()), "/tmp", real("/tmp")])];
  const ctx: PathContext = { root: real(root), home: os.homedir(), tmp };
  const file = path.join(outDir, `${process.pid}-${threadId}.ndjson`);
  const seen = new Set<string>();
  mkdirSync(outDir, { recursive: true });

  const recorder: Recorder = {
    ctx,
    outDir,
    busy: false,
    quiet(fn) {
      const was = recorder.busy;
      recorder.busy = true;
      try {
        return fn();
      } finally {
        recorder.busy = was;
      }
    },
    record(kind, target, from) {
      if (recorder.busy) return;
      recorder.quiet(() => {
        const origin = from ?? attribute(stackFrames(recorder.record), ctx);
        const event: CapabilityEvent = { kind, target, source: toSource(origin) };
        const key = capabilityKey(event);
        if (seen.has(key)) return;
        seen.add(key);
        // Written at once, one line per new event: a worker killed mid-test keeps what it saw.
        appendFileSync(file, `${JSON.stringify(event)}\n`);
      });
    },
  };
  return recorder;
}
