import childProcess from "node:child_process";
import dns from "node:dns";
import fs from "node:fs";
import module from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import workerThreads from "node:worker_threads";
import { normalizeHost, normalizePath } from "../normalize.js";
import { isSensitive } from "../sensitive.js";
import {
  attribute,
  frameFile,
  isInternal,
  OUT_ENV,
  originOf,
  type Recorder,
  ROOT_ENV,
  stackFrames,
} from "./recorder.js";

type Fn = (this: unknown, ...args: unknown[]) => unknown;
type Before = (args: unknown[]) => unknown[] | undefined;

const SELF_URL = import.meta.url;
const SELF = fileURLToPath(SELF_URL);
const IMPORT_FLAG = `--import=${SELF_URL}`;

/**
 * Replaces `target[name]` with a function that first runs `before` (which may record an
 * event and may return changed arguments), then calls the original. Constructors and
 * extra properties such as `util.promisify.custom` keep working.
 */
function wrap(r: Recorder, target: object, name: string, before: Before): void {
  const holder = target as Record<string, unknown>;
  const original = holder[name];
  if (typeof original !== "function") return;
  const fn = original as Fn;
  const wrapped = function (this: unknown, ...args: unknown[]): unknown {
    let call = args;
    if (!r.busy) {
      try {
        call = before(args) ?? args;
      } catch {
        // A watcher bug must never break the code under test.
      }
    }
    return new.target ? Reflect.construct(fn, call, new.target) : Reflect.apply(fn, this, call);
  };
  for (const key of Reflect.ownKeys(fn)) {
    if (key === "length" || key === "name" || key === "prototype") continue;
    const descriptor = Object.getOwnPropertyDescriptor(fn, key);
    if (descriptor) Object.defineProperty(wrapped, key, descriptor);
  }
  Object.defineProperty(wrapped, "name", { value: fn.name });
  Object.defineProperty(wrapped, "length", { value: fn.length });
  if (fn.prototype) wrapped.prototype = fn.prototype;
  holder[name] = wrapped;
}

/**
 * True when user-land code made the call itself, not Node on its behalf: `net` looking up
 * a host, or `child_process` copying the environment, are not new capabilities.
 */
function calledDirectly(frames: readonly NodeJS.CallSite[]): boolean {
  for (const frame of frames) {
    const file = frameFile(frame);
    if (!file || file === SELF) continue;
    return !isInternal(file);
  }
  return false;
}

function toPath(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (value instanceof URL) return value.protocol === "file:" ? fileURLToPath(value) : undefined;
  if (Buffer.isBuffer(value)) return value.toString();
  return undefined;
}

// ── Environment ────────────────────────────────────────────────────────────────

/** Most reads of a variable come from the same place; stop paying for stacks after this. */
const ENV_READS_PER_KEY = 200;

export function hookEnv(r: Recorder): void {
  const real = process.env;
  const reads = new Map<string, number>();
  // `{ ...process.env }` lists the keys, then reads each one in order. That is one
  // "copied the whole environment" event, so while a copy runs, its reads are skipped.
  let copy: { keys: (string | symbol)[]; next: number } | undefined;

  function inCopy(key: string | symbol): boolean {
    if (!copy) return false;
    if (copy.keys[copy.next] === key) {
      copy.next += 1;
      if (copy.next >= copy.keys.length) copy = undefined;
      return true;
    }
    copy = undefined;
    return false;
  }

  /** Records a read of `key`; returns false when Node, not user code, did the read. */
  function note(key: string | symbol): boolean {
    if (r.busy || typeof key !== "string" || key.startsWith("GHOSTDIFF_")) return true;
    const count = reads.get(key) ?? 0;
    if (count >= ENV_READS_PER_KEY) return true;
    reads.set(key, count + 1);
    const origin = r.quiet(() => {
      const frames = stackFrames(note);
      return calledDirectly(frames) ? attribute(frames, r.ctx) : undefined;
    });
    if (origin) r.record("env", key, origin);
    return origin !== undefined;
  }

  process.env = new Proxy(real, {
    get(target, key) {
      if (!inCopy(key)) note(key);
      return target[key as string];
    },
    has(target, key) {
      if (!inCopy(key)) note(key);
      return key in target;
    },
    ownKeys(target) {
      const keys = Reflect.ownKeys(target);
      copy = undefined;
      if (!r.busy && keys.length > 0 && note("*")) {
        copy = { keys, next: 0 };
        queueMicrotask(() => {
          copy = undefined;
        });
      }
      return keys;
    },
    set(target, key, value) {
      (target as Record<string, unknown>)[key as string] = value;
      return true;
    },
    deleteProperty(target, key) {
      delete target[key as string];
      return true;
    },
  });
}

/**
 * Records an event for whoever called the hooked function. `direct` drops calls that Node
 * made on its own; `needOrigin` drops events with no file or package on the stack (Node
 * work running later on behalf of a call that was already recorded, such as `fetch`).
 */
function recordCall(
  r: Recorder,
  kind: Parameters<Recorder["record"]>[0],
  target: string,
  options: { direct?: boolean; needOrigin?: boolean } = {},
): void {
  const origin = r.quiet(() => {
    const frames = stackFrames(recordCall);
    if (options.direct && !calledDirectly(frames)) return undefined;
    const found = attribute(frames, r.ctx);
    if (options.needOrigin && !found.file && !found.package) return undefined;
    return found;
  });
  if (origin) r.record(kind, target, origin);
}

// ── Files ──────────────────────────────────────────────────────────────────────

const WRITES_FIRST_ARG = [
  "writeFile",
  "appendFile",
  "mkdir",
  "mkdtemp",
  "rm",
  "rmdir",
  "unlink",
  "truncate",
  "chmod",
];
const WRITES_SECOND_ARG = ["rename", "copyFile", "cp", "symlink", "link"];
const READS = ["readFile"];
const { O_WRONLY, O_RDWR, O_APPEND, O_CREAT, O_TRUNC } = fs.constants;
const WRITE_BITS = O_WRONLY | O_RDWR | O_APPEND | O_CREAT | O_TRUNC;

function writesTo(flags: unknown): boolean {
  if (typeof flags === "number") return (flags & WRITE_BITS) !== 0;
  return typeof flags === "string" && /[wa+]/.test(flags);
}

export function hookFs(r: Recorder): void {
  const named = (raw: unknown): string | undefined => {
    const file = toPath(raw);
    return file === undefined ? undefined : normalizePath(path.resolve(file), r.ctx);
  };
  const write = (raw: unknown, suffix = ""): void => {
    const file = named(raw);
    if (file !== undefined) recordCall(r, "fs.write", file + suffix, { needOrigin: true });
  };
  const read = (raw: unknown): void => {
    const file = named(raw);
    if (file !== undefined && isSensitive(file))
      recordCall(r, "fs.read", file, { needOrigin: true });
  };
  const open = (args: unknown[]): undefined => {
    if (writesTo(args[1])) write(args[0]);
    else read(args[0]);
    return undefined;
  };

  for (const [api, sync] of [
    [fs, true],
    [fs.promises, false],
  ] as const) {
    const names = (list: string[]) => (sync ? list.flatMap((n) => [n, `${n}Sync`]) : list);
    for (const name of names(WRITES_FIRST_ARG)) {
      const suffix = name.startsWith("mkdtemp") ? "*" : "";
      wrap(r, api, name, (args) => {
        write(args[0], suffix);
        return undefined;
      });
    }
    for (const name of names(WRITES_SECOND_ARG)) {
      wrap(r, api, name, (args) => {
        write(args[1]);
        return undefined;
      });
    }
    for (const name of names(READS)) {
      wrap(r, api, name, (args) => {
        read(args[0]);
        return undefined;
      });
    }
    for (const name of names(["open"])) wrap(r, api, name, open);
  }
  wrap(r, fs, "createWriteStream", (args) => {
    write(args[0]);
    return undefined;
  });
  wrap(r, fs, "createReadStream", (args) => {
    read(args[0]);
    return undefined;
  });
}

// ── Network ────────────────────────────────────────────────────────────────────

function socketTarget(args: unknown[], r: Recorder): string | undefined {
  let first = args[0];
  // net.connect() hands the socket its arguments already normalized, as an array.
  if (Array.isArray(first)) first = first[0];
  if (typeof first === "number") return normalizeHost(args[1] as string | undefined, first);
  if (typeof first === "string") return `unix:${normalizePath(path.resolve(first), r.ctx)}`;
  if (first && typeof first === "object") {
    const options = first as { host?: string; port?: number | string; path?: string };
    if (options.path) return `unix:${normalizePath(path.resolve(options.path), r.ctx)}`;
    return normalizeHost(options.host, options.port);
  }
  return undefined;
}

const DEFAULT_PORTS: Record<string, string> = {
  "http:": "80",
  "https:": "443",
  "ws:": "80",
  "wss:": "443",
};

function fetchTarget(input: unknown): string | undefined {
  const raw =
    typeof input === "string" || input instanceof URL
      ? input
      : (input as { url?: unknown } | null)?.url;
  if (typeof raw !== "string" && !(raw instanceof URL)) return undefined;
  const url = new URL(raw);
  const port = url.port || DEFAULT_PORTS[url.protocol];
  if (port === undefined) return undefined;
  return normalizeHost(url.hostname.replace(/^\[|\]$/g, ""), port);
}

const DNS_CALLS = [
  "lookup",
  "resolve",
  "resolve4",
  "resolve6",
  "resolveAny",
  "resolveCaa",
  "resolveCname",
  "resolveMx",
  "resolveNaptr",
  "resolveNs",
  "resolvePtr",
  "resolveSoa",
  "resolveSrv",
  "resolveTxt",
];

export function hookNetwork(r: Recorder): void {
  wrap(r, net.Socket.prototype, "connect", (args) => {
    const target = socketTarget(args, r);
    if (target) recordCall(r, "network", target, { needOrigin: true });
    return undefined;
  });
  wrap(r, globalThis, "fetch", (args) => {
    const target = fetchTarget(args[0]);
    if (target) recordCall(r, "network", target);
    return undefined;
  });
  const lookup = (args: unknown[]): undefined => {
    if (typeof args[0] === "string") {
      recordCall(r, "network", `dns:${args[0].toLowerCase()}`, { direct: true });
    }
    return undefined;
  };
  for (const api of [dns, dns.promises, dns.Resolver.prototype, dns.promises.Resolver.prototype]) {
    for (const name of DNS_CALLS) wrap(r, api, name, lookup);
  }
}

// ── Processes ──────────────────────────────────────────────────────────────────

const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "cmd", "powershell", "pwsh"]);

function programName(command: string): string {
  if (command === process.execPath) return "node";
  return path.basename(command).replace(/\.(?:exe|cmd|bat)$/i, "");
}

/** Each program a shell line runs: `curl x | sh && rm y` → curl, sh, rm. */
function programsIn(script: string): string[] {
  const names = script
    .split(/\|\||&&|[|;&\n]/)
    .map(
      (part) =>
        part
          .trim()
          .replace(/^(?:\w+=\S*\s+)+/, "")
          .split(/\s+/)[0] ?? "",
    )
    .map((word) => word.replace(/^["'(]+|["')]+$/g, ""))
    .filter(Boolean)
    .map(programName);
  return [...new Set(names)];
}

/** The programs that will really run: for `sh -c "curl …"` and `exec("curl …")`, curl. */
function processTargets(command: unknown, args: unknown, shell: boolean): string[] {
  if (typeof command !== "string") return [];
  if (shell) return programsIn(command);
  const name = programName(command);
  if (SHELLS.has(name) && Array.isArray(args)) {
    const at = args.findIndex((a) => a === "-c" || a === "/c" || a === "-Command");
    const script = args[at + 1];
    if (at !== -1 && typeof script === "string") return programsIn(script);
  }
  return [name];
}

function isOptions(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function addImport(nodeOptions: unknown): string {
  const current = typeof nodeOptions === "string" ? nodeOptions : "";
  return current.includes(SELF_URL) ? current : `${current} ${IMPORT_FLAG}`.trim();
}

export function hookProcesses(r: Recorder): void {
  const real = process.env;
  const watcherVars = {
    [OUT_ENV]: r.outDir,
    [ROOT_ENV]: real[ROOT_ENV] ?? r.ctx.root,
  };

  /** Children started with their own `env` would lose the watcher; give it back. */
  const keepWatching = (args: unknown[], at: number): unknown[] => {
    const options = args[at];
    if (!isOptions(options) || !isOptions(options.env)) return args;
    const env = r.quiet(() => ({ ...(options.env as Record<string, unknown>) }));
    const copy = [...args];
    copy[at] = {
      ...options,
      env: { ...env, ...watcherVars, NODE_OPTIONS: addImport(env.NODE_OPTIONS) },
    };
    return copy;
  };

  // [name, where the options object is, does the command go through a shell]
  const spawners: [string, "after-args" | 1, boolean][] = [
    ["spawn", "after-args", false],
    ["spawnSync", "after-args", false],
    ["execFile", "after-args", false],
    ["execFileSync", "after-args", false],
    ["fork", "after-args", false],
    ["exec", 1, true],
    ["execSync", 1, true],
  ];
  for (const [name, where, viaShell] of spawners) {
    wrap(r, childProcess, name, (args) => {
      const at = where === 1 ? 1 : Array.isArray(args[1]) ? 2 : 1;
      const options = isOptions(args[at]) ? args[at] : undefined;
      const shell = viaShell || Boolean(options?.shell);
      const targets =
        name === "fork"
          ? ["node"]
          : processTargets(args[0], Array.isArray(args[1]) ? args[1] : undefined, shell);
      for (const target of targets) recordCall(r, "process", target);
      return keepWatching(args, at);
    });
  }
}

// ── Worker threads ─────────────────────────────────────────────────────────────

/**
 * Worker threads ignore NODE_OPTIONS' --import, so each new worker gets the watcher
 * explicitly: on its command line, or, for workers made from a code string, as a first line.
 */
export function hookWorkers(r: Recorder): void {
  wrap(r, workerThreads, "Worker", (args) => {
    const [code, rawOptions] = args;
    const options = isOptions(rawOptions) ? { ...rawOptions } : {};
    if (isOptions(options.env)) {
      options.env = r.quiet(() => ({
        ...(options.env as Record<string, unknown>),
        [OUT_ENV]: r.outDir,
        [ROOT_ENV]: r.ctx.root,
      }));
    }
    if (options.eval && typeof code === "string") {
      const load = `process.getBuiltinModule("node:module").createRequire(${JSON.stringify(SELF)})(${JSON.stringify(SELF)});`;
      return [`${load}\n${code}`, options, ...args.slice(2)];
    }
    const execArgv = Array.isArray(options.execArgv) ? options.execArgv : process.execArgv;
    if (!execArgv.some((arg) => String(arg).includes(SELF_URL))) {
      options.execArgv = [...execArgv, IMPORT_FLAG];
    }
    return [code, options, ...args.slice(2)];
  });
}

// ── Modules ────────────────────────────────────────────────────────────────────

/** Records every npm package and Node built-in that gets loaded, and who loaded it. */
export function hookModules(r: Recorder): void {
  if (typeof module.registerHooks !== "function") return;
  module.registerHooks({
    resolve(specifier, context, nextResolve) {
      const result = nextResolve(specifier, context);
      if (r.busy) return result;
      try {
        const parent = context.parentURL?.startsWith("file:")
          ? fileURLToPath(context.parentURL)
          : undefined;
        if (parent && parent !== SELF) {
          const loaded = result.url.startsWith("file:")
            ? originOf(fileURLToPath(result.url), r.ctx).package
            : result.url.startsWith("node:")
              ? result.url
              : undefined;
          const by = originOf(parent, r.ctx);
          if (loaded && loaded !== by.package) r.record("module", loaded, by);
        }
      } catch {
        // Never break module loading.
      }
      return result;
    },
  });
}
