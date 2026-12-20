import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import { type CodeFinding, type FileChange, TEST_FILE } from "./changes.js";

const SOURCE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/;

export interface ImportBinding {
  /** Local name in the file. */
  local: string;
  /** `default`, `*`, or the exported name. */
  imported: string;
  specifier: string;
  /** Line of the import statement. */
  line: number;
}

/** Turns `a, b as c, type D` into [[a, a], [b, c]]. */
function namedList(list: string, rename: RegExp): [string, string][] {
  const out: [string, string][] = [];
  for (const part of list.split(",")) {
    const item = part.trim();
    if (!item || /^type\s/.test(item)) continue;
    const m = item.match(rename);
    if (m?.[1]) out.push([m[1], m[2] ?? m[1]]);
  }
  return out;
}

/** The imports and requires in a file, with the line each one starts on. */
export function parseImports(source: string): ImportBinding[] {
  const bindings: ImportBinding[] = [];
  const lineAt = (index: number) => source.slice(0, index).split("\n").length;

  const esm =
    /\bimport\s+(?!type\b)(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\*\s+as\s+([A-Za-z_$][\w$]*)|\{([^}]*)\})?\s*from\s*["']([^"']+)["']/g;
  for (const m of source.matchAll(esm)) {
    const [, def, ns, named, specifier] = m;
    if (!specifier || m.index === undefined) continue;
    const line = lineAt(m.index);
    if (def) bindings.push({ local: def, imported: "default", specifier, line });
    if (ns) bindings.push({ local: ns, imported: "*", specifier, line });
    if (named) {
      for (const [imported, local] of namedList(
        named,
        /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/,
      )) {
        bindings.push({ local, imported, specifier, line });
      }
    }
  }

  const cjs =
    /\b(?:const|let|var)\s+(?:([A-Za-z_$][\w$]*)|\{([^}]*)\})\s*=\s*require\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of source.matchAll(cjs)) {
    const [, whole, named, specifier] = m;
    if (!specifier || m.index === undefined) continue;
    const line = lineAt(m.index);
    if (whole) bindings.push({ local: whole, imported: "*", specifier, line });
    if (named) {
      for (const [imported, local] of namedList(
        named,
        /^([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$]*))?$/,
      )) {
        bindings.push({ local, imported, specifier, line });
      }
    }
  }
  return bindings;
}

/** `lodash/fp` → `lodash`, `@scope/pkg/x` → `@scope/pkg`. */
export function packageName(specifier: string): string {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : (parts[0] ?? specifier);
}

/** Path aliases from tsconfig/jsconfig `paths`, e.g. `@/` or `~lib/`. */
function aliasPrefixes(root: string): string[] {
  const prefixes: string[] = [];
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    try {
      const text = readFileSync(path.join(root, name), "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/(^|[^:"])\/\/.*$/gm, "$1");
      const paths = text.match(/"paths"\s*:\s*\{([^}]*)\}/);
      for (const key of paths?.[1]?.matchAll(/"([^"]+)"\s*:/g) ?? []) {
        if (key[1]) prefixes.push(key[1].replace(/\*.*$/, ""));
      }
    } catch {
      // no config
    }
  }
  return prefixes.filter(Boolean);
}

/** Names of the project's own packages: the nearest package.json above `file`, up to `root`. */
function ownPackageNames(root: string, file: string): Set<string> {
  const names = new Set<string>();
  for (let dir = path.dirname(file); ; dir = path.dirname(dir)) {
    try {
      const name = (
        JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) as {
          name?: unknown;
        }
      ).name;
      if (typeof name === "string") names.add(name);
    } catch {
      // no package.json here
    }
    if (dir === root || path.dirname(dir) === dir) break;
  }
  return names;
}

function isPackageSpecifier(specifier: string, aliases: string[]): boolean {
  if (/^[./]/.test(specifier) || specifier.startsWith("#")) return false;
  if (/^[a-z]+:/.test(specifier) && !specifier.startsWith("node:")) return false; // virtual:, bun:, …
  if (/^[@~]\//.test(specifier)) return false;
  return !aliases.some((a) => specifier.startsWith(a));
}

interface Probe {
  /** Absolute path of the file that imports. */
  from: string;
  specifier: string;
  /** Names to look up on the module (`default.x` means a property of the default export). */
  names: string[];
}

interface ProbeResult {
  /** `missing`: no such package. `unknown`: it exists but could not be loaded. */
  status: "ok" | "missing" | "unknown";
  absent: string[];
}

/**
 * Runs in a separate Node process: loads each module the way the importing file would
 * and reports which names it does not have.
 */
const PROBE_SCRIPT = `
const { createRequire, isBuiltin } = require("node:module");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const probes = JSON.parse(require("node:fs").readFileSync(0, "utf8"));

function pkgName(s) { const p = s.split("/"); return s.startsWith("@") ? p.slice(0, 2).join("/") : p[0]; }

function findPackageDir(from, name) {
  for (let dir = path.dirname(from); ; dir = path.dirname(dir)) {
    const candidate = path.join(dir, "node_modules", name);
    if (existsSync(path.join(candidate, "package.json"))) return candidate;
    if (path.dirname(dir) === dir) return undefined;
  }
}

function pick(entry) {
  if (typeof entry === "string") return entry;
  if (Array.isArray(entry)) { for (const e of entry) { const r = pick(e); if (r) return r; } return undefined; }
  if (entry && typeof entry === "object") {
    for (const k of ["node", "import", "module", "default", "require"]) if (k in entry) { const r = pick(entry[k]); if (r) return r; }
  }
  return undefined;
}

function esmEntry(dir, specifier) {
  const pkg = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8"));
  const sub = "." + specifier.slice(pkgName(specifier).length);
  let target;
  if (pkg.exports !== undefined) {
    const ex = pkg.exports;
    const map = typeof ex === "object" && !Array.isArray(ex) && Object.keys(ex).some((k) => k.startsWith(".")) ? ex : { ".": ex };
    target = pick(map[sub]);
  } else if (sub === ".") {
    target = pkg.module || pkg.main || "index.js";
  } else {
    target = sub;
  }
  return target ? path.join(dir, target) : undefined;
}

async function load(from, specifier) {
  if (isBuiltin(specifier)) return { mod: await import(specifier) };
  const dir = findPackageDir(from, pkgName(specifier));
  if (!dir) return { missing: true };
  let file;
  try { file = createRequire(from).resolve(specifier); } catch { file = esmEntry(dir, specifier); }
  if (!file) return {};
  return { mod: await import(pathToFileURL(file).href) };
}

(async () => {
  const out = [];
  for (const p of probes) {
    try {
      const { mod, missing } = await load(p.from, p.specifier);
      if (missing) { out.push({ status: "missing", absent: [] }); continue; }
      if (!mod) { out.push({ status: "unknown", absent: [] }); continue; }
      const def = mod.default;
      const has = (obj, key) => obj != null && (typeof obj === "object" || typeof obj === "function") && key in obj;
      const absent = p.names.filter((n) => {
        if (n.startsWith("default.")) { const k = n.slice(8); return !has(def ?? mod, k) && !has(mod, k); }
        if (n.startsWith("*.")) { const k = n.slice(2); return !has(mod, k) && !has(def, k); }
        return !has(mod, n) && !has(def, n);
      });
      out.push({ status: "ok", absent });
    } catch {
      out.push({ status: "unknown", absent: [] });
    }
  }
  process.stdout.write(JSON.stringify(out));
  process.exit(0);
})();
`;

async function probeModules(cwd: string, probes: Probe[]): Promise<ProbeResult[]> {
  if (probes.length === 0) return [];
  const child = execFile(process.execPath, ["-e", PROBE_SCRIPT], {
    cwd,
    timeout: 60_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: "", GHOSTDIFF_OUT: "" },
  });
  child.stdin?.end(JSON.stringify(probes));
  const stdout = await new Promise<string>((resolve) => {
    let out = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      out += chunk;
    });
    child.on("close", () => resolve(out));
    child.on("error", () => resolve(""));
  });
  try {
    const parsed = JSON.parse(stdout.slice(stdout.indexOf("["))) as ProbeResult[];
    return parsed.length === probes.length ? parsed : probes.map(() => unknown());
  } catch {
    return probes.map(() => unknown());
  }
}

function unknown(): ProbeResult {
  return { status: "unknown", absent: [] };
}

interface Use {
  name: string;
  line: number;
  code: string;
  kind: "named" | "member";
}

/**
 * Finds calls to functions that don't exist: named imports a package doesn't export,
 * `pkg.method()` calls on packages and Node built-ins that have no such method, and
 * imports of packages that aren't installed. Only lines your changes add are checked,
 * against the versions actually installed.
 */
export async function findMadeUpApis(
  root: string,
  changes: readonly FileChange[],
): Promise<CodeFinding[]> {
  const aliases = aliasPrefixes(root);
  const probes: Probe[] = [];
  const meta: { file: string; specifier: string; uses: Use[]; importLine: number }[] = [];

  for (const change of changes) {
    if (change.status === "deleted" || !SOURCE.test(change.file) || TEST_FILE.test(change.file))
      continue;
    if (/\.d\.[cm]?ts$/.test(change.file)) continue;
    const abs = path.join(root, change.file);
    let source: string;
    try {
      source = readFileSync(abs, "utf8");
    } catch {
      continue;
    }
    const added = new Map<number, string>();
    for (const hunk of change.hunks) for (const l of hunk.added) added.set(l.line, l.code);
    if (added.size === 0) continue;

    const isTs = /\.[cm]?tsx?$/.test(change.file);
    const own = ownPackageNames(root, abs);
    const lines = source.split("\n");
    const bySpecifier = new Map<string, { uses: Use[]; importLine: number; newImport: boolean }>();

    for (const b of parseImports(source)) {
      if (!isPackageSpecifier(b.specifier, aliases) || own.has(packageName(b.specifier))) continue;
      let entry = bySpecifier.get(b.specifier);
      if (!entry) {
        entry = { uses: [], importLine: b.line, newImport: added.has(b.line) };
        bySpecifier.set(b.specifier, entry);
      }
      const esc = b.local.replace(/\$/g, "\\$");

      if (b.imported === "default" || b.imported === "*") {
        // pkg.method( on added lines: a call is runtime use, never a type.
        const call = new RegExp(`(?<![\\w$.])${esc}\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`, "g");
        for (const [line, code] of added) {
          for (const m of code.matchAll(call)) {
            if (m[1]) {
              entry.uses.push({
                name: `${b.imported === "*" ? "*" : "default"}.${m[1]}`,
                line,
                code,
                kind: "member",
              });
            }
          }
        }
      } else if (added.has(b.line)) {
        // A new named import. In TypeScript it may be a type: only check it if the
        // file uses it as a value.
        if (isTs) {
          const asValue = new RegExp(
            `(?<![\\w$.])(?:new\\s+)?${esc}\\s*[(.]|<${esc}[\\s/>]|\\bnew\\s+${esc}\\b`,
          );
          const used = lines.some((code, i) => i + 1 !== b.line && asValue.test(code));
          if (!used) continue;
        }
        entry.uses.push({
          name: b.imported,
          line: b.line,
          code: lines[b.line - 1] ?? "",
          kind: "named",
        });
      }
    }

    for (const [specifier, entry] of bySpecifier) {
      if (entry.uses.length === 0 && !entry.newImport) continue;
      if (isBuiltin(specifier) && entry.uses.length === 0) continue;
      probes.push({
        from: abs,
        specifier,
        names: [...new Set(entry.uses.map((u) => u.name))],
      });
      meta.push({ file: change.file, specifier, uses: entry.uses, importLine: entry.importLine });
    }
  }

  const answers = await probeModules(root, probes);
  const results: CodeFinding[] = [];
  answers.forEach((answer, i) => {
    const m = meta[i];
    if (!m) return;
    if (answer.status === "missing") {
      const pkg = packageName(m.specifier);
      results.push({
        rule: "missing-package",
        severity: "high",
        file: m.file,
        line: m.importLine,
        code: (readLine(root, m.file, m.importLine) ?? "").trim(),
        message: `Package "${pkg}" is not installed. If it was made up, an attacker can publish a package with that name.`,
      });
      return;
    }
    if (answer.status !== "ok") return;
    const absent = new Set(answer.absent);
    const seen = new Set<string>();
    for (const use of m.uses) {
      if (!absent.has(use.name) || seen.has(`${use.name}|${use.line}`)) continue;
      seen.add(`${use.name}|${use.line}`);
      const name = use.name.replace(/^(?:default|\*)\./, "");
      results.push({
        rule: use.kind === "named" ? "missing-export" : "missing-member",
        severity: "high",
        file: m.file,
        line: use.line,
        code: use.code.trim(),
        message:
          use.kind === "named"
            ? `"${m.specifier}" has no export named "${name}" in the installed version.`
            : `"${m.specifier}" has no function "${name}" in the installed version.`,
      });
    }
  });
  return results;
}

function readLine(root: string, file: string, line: number): string | undefined {
  try {
    return readFileSync(path.join(root, file), "utf8").split("\n")[line - 1];
  } catch {
    return undefined;
  }
}
