import path from "node:path";

/** Where the run happened, so absolute paths can be rewritten into stable ones. */
export interface PathContext {
  root: string;
  home: string;
  tmp: readonly string[];
}

// Characters that change on every run: dates and times (`2026-12-20T10_27_14_539Z`),
// hex IDs and UUIDs, and long numbers (timestamps, PIDs).
const CHANGING =
  /\d{4}-\d\d-\d\dT\d\d[_:]\d\d[_:]\d\d(?:[_.:]\d+)?Z?|[0-9a-f]{8,}(?:-[0-9a-f]{4,})*|\d{5,}/gi;
// Temp names also get short letter+digit suffixes (mkdtemp's `a8Xk2p`) and PIDs
// (`pino-8854-…`). Only applied to temp paths: in project paths the same shapes are real
// names, like `base64.ts` or `es2022`.
const TEMP_SUFFIX = /(?=[a-z]*\d)(?=\d*[a-z])[a-z\d]{6,}|\d{3,}/gi;

/** Replaces the parts of a path segment that differ between runs with `*`. */
export function collapseRandom(segment: string, temp = true): string {
  const stable = segment.replace(CHANGING, "*");
  return temp ? stable.replace(TEMP_SUFFIX, "*") : stable;
}

function isInside(file: string, dir: string): boolean {
  return file === dir || file.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
}

function under(prefix: string, file: string, dir: string, temp: boolean): string {
  const rel = path.relative(dir, file).split(path.sep);
  return rel[0] === "" ? prefix : `${prefix}/${rel.map((p) => collapseRandom(p, temp)).join("/")}`;
}

/**
 * Rewrites an absolute path so the same file gets the same name on every run and every
 * machine: `<root>/…` for the project, `<tmp>/…` for temp files, `~/…` for the home
 * directory, with IDs and timestamps replaced by `*`.
 */
export function normalizePath(file: string, ctx: PathContext): string {
  const abs = path.resolve(ctx.root, file);
  if (isInside(abs, ctx.root)) return under("<root>", abs, ctx.root, false);
  for (const tmp of ctx.tmp) {
    if (isInside(abs, tmp)) return under("<tmp>", abs, tmp, true);
  }
  if (ctx.home && isInside(abs, ctx.home)) return under("~", abs, ctx.home, false);
  return abs
    .split(path.sep)
    .map((p) => collapseRandom(p, false))
    .join("/");
}

const LOOPBACK = /^(?:localhost|127(?:\.\d{1,3}){3}|::1|0\.0\.0\.0|::|\[::1\])$/i;

/** `host:port`, with local test servers (random ports) folded into one `localhost:*`. */
export function normalizeHost(host: string | undefined, port: number | string | undefined): string {
  const name = (host ?? "localhost").toLowerCase();
  if (LOOPBACK.test(name)) return "localhost:*";
  return port === undefined || port === "" ? name : `${name}:${port}`;
}

/** The npm package a file belongs to, from the last `node_modules` in its path. */
export function packageOf(file: string): string | undefined {
  const parts = file.split(/[\\/]/);
  const at = parts.lastIndexOf("node_modules");
  if (at === -1) return undefined;
  const first = parts[at + 1];
  if (!first) return undefined;
  if (first.startsWith("@")) {
    const second = parts[at + 2];
    return second ? `${first}/${second}` : undefined;
  }
  return first;
}
