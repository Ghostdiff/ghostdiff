// src/index.ts
import { appendFileSync, readFileSync as readFileSync6 } from "fs";

// ../core/dist/index.js
import { execFile as execFile2 } from "child_process";
import { readFileSync as readFileSync2 } from "fs";
import { isBuiltin } from "module";
import path2 from "path";
import { execFile } from "child_process";
import { readFileSync } from "fs";
import path from "path";
import { promisify } from "util";
import { execFile as execFile4, spawn as spawn2 } from "child_process";
import { existsSync as existsSync3, readFileSync as readFileSync5, realpathSync } from "fs";
import { mkdtemp as mkdtemp2, rm as rm2 } from "fs/promises";
import os2 from "os";
import path6 from "path";
import { promisify as promisify3 } from "util";
import { existsSync, readFileSync as readFileSync3 } from "fs";
import path3 from "path";
import { execFile as execFile3 } from "child_process";
import { readFileSync as readFileSync4 } from "fs";
import path4 from "path";
import { promisify as promisify2 } from "util";
import { spawn } from "child_process";
import { existsSync as existsSync2 } from "fs";
import { mkdtemp, readdir, readFile, rm } from "fs/promises";
import os from "os";
import path5 from "path";
import { fileURLToPath } from "url";
var run = promisify(execFile);
var TEST_FILE = /\.(?:test|spec|e2e)\.[^/]+$|(?:^|\/)__tests__\/|(?:^|\/)tests?\/[^/]+\.[^/]+$/;
function parseChanges(output) {
  const files = [];
  let current;
  let hunk;
  let oldLine = 0;
  let newLine = 0;
  let inHeader = false;
  for (const raw of output.split("\n")) {
    const fm = raw.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (fm?.[2]) {
      current = { file: fm[2], status: "modified", hunks: [] };
      files.push(current);
      hunk = void 0;
      inHeader = true;
      continue;
    }
    if (!current) continue;
    if (inHeader) {
      if (raw.startsWith("new file mode")) current.status = "added";
      else if (raw.startsWith("deleted file mode")) current.status = "deleted";
      else if (raw.startsWith("--- a/") && current.status === "deleted") {
        current.file = raw.slice(6);
      }
    }
    const hm = raw.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hm?.[1] && hm[2]) {
      inHeader = false;
      oldLine = Number.parseInt(hm[1], 10);
      newLine = Number.parseInt(hm[2], 10);
      hunk = { newStart: Math.max(newLine, 1), removed: [], added: [] };
      current.hunks.push(hunk);
      continue;
    }
    if (inHeader || !hunk) continue;
    if (raw.startsWith("+")) {
      hunk.added.push({ line: newLine++, code: raw.slice(1) });
    } else if (raw.startsWith("-")) {
      hunk.removed.push({ line: oldLine++, code: raw.slice(1) });
    }
  }
  return files;
}
async function readChanges(cwd, baseCommit) {
  const { stdout } = await run("git", ["diff", "--unified=0", "--no-renames", baseCommit], {
    cwd,
    maxBuffer: 64 * 1024 * 1024
  });
  const changes = parseChanges(stdout);
  const known = new Set(changes.map((c) => c.file));
  const { stdout: untracked } = await run("git", ["ls-files", "--others", "--exclude-standard"], {
    cwd,
    maxBuffer: 16 * 1024 * 1024
  });
  for (const file of untracked.split("\n").filter(Boolean)) {
    if (known.has(file)) continue;
    try {
      const content = readFileSync(path.join(cwd, file), "utf8");
      const added = content.split("\n").map((code, i) => ({ line: i + 1, code }));
      changes.push({ file, status: "added", hunks: [{ newStart: 1, removed: [], added }] });
    } catch {
    }
  }
  return changes;
}
var SOURCE = /\.(?:[cm]?js|jsx|[cm]?ts|tsx)$/;
function namedList(list, rename) {
  const out = [];
  for (const part of list.split(",")) {
    const item = part.trim();
    if (!item || /^type\s/.test(item)) continue;
    const m = item.match(rename);
    if (m?.[1]) out.push([m[1], m[2] ?? m[1]]);
  }
  return out;
}
function parseImports(source2) {
  const bindings = [];
  const lineAt = (index) => source2.slice(0, index).split("\n").length;
  const esm = /\bimport\s+(?!type\b)(?:([A-Za-z_$][\w$]*)\s*,?\s*)?(?:\*\s+as\s+([A-Za-z_$][\w$]*)|\{([^}]*)\})?\s*from\s*["']([^"']+)["']/g;
  for (const m of source2.matchAll(esm)) {
    const [, def, ns, named, specifier] = m;
    if (!specifier || m.index === void 0) continue;
    const line = lineAt(m.index);
    if (def) bindings.push({ local: def, imported: "default", specifier, line });
    if (ns) bindings.push({ local: ns, imported: "*", specifier, line });
    if (named) {
      for (const [imported, local] of namedList(
        named,
        /^([A-Za-z_$][\w$]*)(?:\s+as\s+([A-Za-z_$][\w$]*))?$/
      )) {
        bindings.push({ local, imported, specifier, line });
      }
    }
  }
  const cjs = /\b(?:const|let|var)\s+(?:([A-Za-z_$][\w$]*)|\{([^}]*)\})\s*=\s*require\s*\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of source2.matchAll(cjs)) {
    const [, whole, named, specifier] = m;
    if (!specifier || m.index === void 0) continue;
    const line = lineAt(m.index);
    if (whole) bindings.push({ local: whole, imported: "*", specifier, line });
    if (named) {
      for (const [imported, local] of namedList(
        named,
        /^([A-Za-z_$][\w$]*)(?:\s*:\s*([A-Za-z_$][\w$]*))?$/
      )) {
        bindings.push({ local, imported, specifier, line });
      }
    }
  }
  return bindings;
}
function packageName(specifier) {
  const parts = specifier.split("/");
  return specifier.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0] ?? specifier;
}
function aliasPrefixes(root) {
  const prefixes = [];
  for (const name of ["tsconfig.json", "jsconfig.json"]) {
    try {
      const text = readFileSync2(path2.join(root, name), "utf8").replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:"])\/\/.*$/gm, "$1");
      const paths = text.match(/"paths"\s*:\s*\{([^}]*)\}/);
      for (const key of paths?.[1]?.matchAll(/"([^"]+)"\s*:/g) ?? []) {
        if (key[1]) prefixes.push(key[1].replace(/\*.*$/, ""));
      }
    } catch {
    }
  }
  return prefixes.filter(Boolean);
}
function ownPackageNames(root, file) {
  const names = /* @__PURE__ */ new Set();
  for (let dir = path2.dirname(file); ; dir = path2.dirname(dir)) {
    try {
      const name = JSON.parse(readFileSync2(path2.join(dir, "package.json"), "utf8")).name;
      if (typeof name === "string") names.add(name);
    } catch {
    }
    if (dir === root || path2.dirname(dir) === dir) break;
  }
  return names;
}
function isPackageSpecifier(specifier, aliases) {
  if (/^[./]/.test(specifier) || specifier.startsWith("#")) return false;
  if (/^[a-z]+:/.test(specifier) && !specifier.startsWith("node:")) return false;
  if (/^[@~]\//.test(specifier)) return false;
  return !aliases.some((a) => specifier.startsWith(a));
}
var PROBE_SCRIPT = `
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
async function probeModules(cwd, probes) {
  if (probes.length === 0) return [];
  const child = execFile2(process.execPath, ["-e", PROBE_SCRIPT], {
    cwd,
    timeout: 6e4,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_OPTIONS: "", GHOSTDIFF_OUT: "" }
  });
  child.stdin?.end(JSON.stringify(probes));
  const stdout = await new Promise((resolve) => {
    let out = "";
    child.stdout?.on("data", (chunk) => {
      out += chunk;
    });
    child.on("close", () => resolve(out));
    child.on("error", () => resolve(""));
  });
  try {
    const parsed = JSON.parse(stdout.slice(stdout.indexOf("[")));
    return parsed.length === probes.length ? parsed : probes.map(() => unknown());
  } catch {
    return probes.map(() => unknown());
  }
}
function unknown() {
  return { status: "unknown", absent: [] };
}
async function findMadeUpApis(root, changes) {
  const aliases = aliasPrefixes(root);
  const probes = [];
  const meta = [];
  for (const change of changes) {
    if (change.status === "deleted" || !SOURCE.test(change.file) || TEST_FILE.test(change.file))
      continue;
    if (/\.d\.[cm]?ts$/.test(change.file)) continue;
    const abs = path2.join(root, change.file);
    let source2;
    try {
      source2 = readFileSync2(abs, "utf8");
    } catch {
      continue;
    }
    const added = /* @__PURE__ */ new Map();
    for (const hunk of change.hunks) for (const l of hunk.added) added.set(l.line, l.code);
    if (added.size === 0) continue;
    const isTs = /\.[cm]?tsx?$/.test(change.file);
    const own = ownPackageNames(root, abs);
    const lines = source2.split("\n");
    const bySpecifier = /* @__PURE__ */ new Map();
    for (const b of parseImports(source2)) {
      if (!isPackageSpecifier(b.specifier, aliases) || own.has(packageName(b.specifier))) continue;
      let entry = bySpecifier.get(b.specifier);
      if (!entry) {
        entry = { uses: [], importLine: b.line, newImport: added.has(b.line) };
        bySpecifier.set(b.specifier, entry);
      }
      const esc = b.local.replace(/\$/g, "\\$");
      if (b.imported === "default" || b.imported === "*") {
        const call = new RegExp(`(?<![\\w$.])${esc}\\s*\\.\\s*([A-Za-z_$][\\w$]*)\\s*\\(`, "g");
        for (const [line, code] of added) {
          for (const m of code.matchAll(call)) {
            if (m[1]) {
              entry.uses.push({
                name: `${b.imported === "*" ? "*" : "default"}.${m[1]}`,
                line,
                code,
                kind: "member"
              });
            }
          }
        }
      } else if (added.has(b.line)) {
        if (isTs) {
          const asValue = new RegExp(
            `(?<![\\w$.])(?:new\\s+)?${esc}\\s*[(.]|<${esc}[\\s/>]|\\bnew\\s+${esc}\\b`
          );
          const used = lines.some((code, i) => i + 1 !== b.line && asValue.test(code));
          if (!used) continue;
        }
        entry.uses.push({
          name: b.imported,
          line: b.line,
          code: lines[b.line - 1] ?? "",
          kind: "named"
        });
      }
    }
    for (const [specifier, entry] of bySpecifier) {
      if (entry.uses.length === 0 && !entry.newImport) continue;
      if (isBuiltin(specifier) && entry.uses.length === 0) continue;
      probes.push({
        from: abs,
        specifier,
        names: [...new Set(entry.uses.map((u) => u.name))]
      });
      meta.push({ file: change.file, specifier, uses: entry.uses, importLine: entry.importLine });
    }
  }
  const answers = await probeModules(root, probes);
  const results = [];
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
        message: `Package "${pkg}" is not installed. If it was made up, an attacker can publish a package with that name.`
      });
      return;
    }
    if (answer.status !== "ok") return;
    const absent = new Set(answer.absent);
    const seen = /* @__PURE__ */ new Set();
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
        message: use.kind === "named" ? `"${m.specifier}" has no export named "${name}" in the installed version.` : `"${m.specifier}" has no function "${name}" in the installed version.`
      });
    }
  });
  return results;
}
function readLine(root, file, line) {
  try {
    return readFileSync2(path2.join(root, file), "utf8").split("\n")[line - 1];
  } catch {
    return void 0;
  }
}
function parsePnpmLock(content) {
  const pkgs = /* @__PURE__ */ new Map();
  let inPackages = false;
  for (const line of content.split("\n")) {
    if (/^packages:/.test(line)) {
      inPackages = true;
      continue;
    }
    if (inPackages && /^\S/.test(line)) {
      inPackages = false;
      continue;
    }
    if (!inPackages) continue;
    let m = line.match(/^ {2}'?(@[^@']+\/[^@']+|[^@'\s/]+)@([^':]+)'?:/);
    if (m?.[1] && m[2]) {
      pkgs.set(m[1], m[2]);
      continue;
    }
    m = line.match(/^ {2}\/(@[^/]+\/[^/]+|[^/]+)\/([^/:]+):/);
    if (m?.[1] && m[2]) pkgs.set(m[1], m[2]);
  }
  return pkgs;
}
function parseNpmLock(content) {
  const data = JSON.parse(content);
  const pkgs = /* @__PURE__ */ new Map();
  for (const [key, value] of Object.entries(data.packages ?? {})) {
    if (!key) continue;
    const name = key.replace(/^.*node_modules\//, "");
    if (name && value.version) pkgs.set(name, value.version);
  }
  return pkgs;
}
function parseYarnLock(content) {
  const pkgs = /* @__PURE__ */ new Map();
  let currentName;
  for (const line of content.split("\n")) {
    if (!line.startsWith(" ") && line.includes("@")) {
      const m = line.match(/^"?(@[^@"\s]+\/[^@"\s]+|[^@"\s]+)@/);
      if (m?.[1]) currentName = m[1];
    }
    const ver = line.match(/^\s+version:?\s+"?([^"\s]+)/);
    if (ver?.[1] && currentName) {
      pkgs.set(currentName, ver[1]);
      currentName = void 0;
    }
  }
  return pkgs;
}
function lockfileName(pm) {
  switch (pm) {
    case "pnpm":
      return "pnpm-lock.yaml";
    case "yarn":
      return "yarn.lock";
    case "bun":
      return "bun.lock";
    default:
      return "package-lock.json";
  }
}
function readLockfile(dir, pm) {
  const file = path3.join(dir, lockfileName(pm));
  if (!existsSync(file)) return /* @__PURE__ */ new Map();
  const content = readFileSync3(file, "utf8");
  switch (pm) {
    case "pnpm":
      return parsePnpmLock(content);
    case "npm":
      return parseNpmLock(content);
    case "yarn":
      return parseYarnLock(content);
    case "bun":
      return parseNpmLock(content);
  }
}
function registryUrl(name, suffix = "") {
  const encoded = name.startsWith("@") ? `@${encodeURIComponent(name.slice(1))}` : encodeURIComponent(name);
  return `https://registry.npmjs.org/${encoded}${suffix}`;
}
var INSTALL_HOOKS = ["preinstall", "install", "postinstall"];
async function queryRegistry(name, version) {
  const timeout = 5e3;
  try {
    const [verRes, metaRes] = await Promise.all([
      fetch(registryUrl(name, `/${version}`), { signal: AbortSignal.timeout(timeout) }),
      fetch(registryUrl(name), { signal: AbortSignal.timeout(timeout) })
    ]);
    let hasInstallScripts = false;
    let scripts = [];
    if (verRes.ok) {
      const data = await verRes.json();
      const pkgScripts = data.scripts;
      if (pkgScripts) {
        scripts = INSTALL_HOOKS.filter((s) => pkgScripts[s]);
        hasInstallScripts = scripts.length > 0;
      }
    }
    let publishedAt;
    let ageInDays;
    if (metaRes.ok) {
      const meta = await metaRes.json();
      if (meta.time?.[version]) {
        publishedAt = meta.time[version];
        ageInDays = Math.floor((Date.now() - new Date(publishedAt).getTime()) / 864e5);
      }
    }
    const result = { hasInstallScripts, scripts };
    if (publishedAt !== void 0) result.publishedAt = publishedAt;
    if (ageInDays !== void 0) result.ageInDays = ageInDays;
    return result;
  } catch {
    return { hasInstallScripts: false, scripts: [] };
  }
}
async function checkNewDeps(baseDir, headDir, pm) {
  const basePkgs = readLockfile(baseDir, pm);
  const headPkgs = readLockfile(headDir, pm);
  const newPkgs = [];
  for (const [name, version] of headPkgs) {
    if (!basePkgs.has(name)) newPkgs.push({ name, version });
  }
  return Promise.all(
    newPkgs.map(async (pkg) => {
      const info = await queryRegistry(pkg.name, pkg.version);
      return { ...pkg, ...info };
    })
  );
}
var TOOL_OUTPUT = /^<root>\/(?:.*\/)?(?:node_modules\/\.(?:cache|vite|vite-temp|vitest)|\.turbo|\.nyc_output|coverage|\.jest-cache|\.eslintcache|tsconfig\.tsbuildinfo)(?:\/|$)/;
function isToolOutput(event) {
  return event.kind === "fs.write" && TOOL_OUTPUT.test(event.target);
}
var capabilityId = (e) => `${e.kind}|${e.target}`;
function group(events) {
  const byId = /* @__PURE__ */ new Map();
  for (const event of events) {
    if (isToolOutput(event)) continue;
    const id = capabilityId(event);
    const found = byId.get(id);
    if (found) found.sources.push(event.source);
    else byId.set(id, { kind: event.kind, target: event.target, sources: [event.source] });
  }
  return byId;
}
var KIND_ORDER = ["network", "env", "fs.read", "process", "fs.write", "module"];
function byKindThenTarget(a, b) {
  const kind = KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind);
  if (kind !== 0) return kind;
  return a.target < b.target ? -1 : a.target > b.target ? 1 : 0;
}
function diffEvents(base, head) {
  const before = group(base);
  const after = group(head);
  const added = [...after.entries()].filter(([id]) => !before.has(id)).map(([, c]) => c);
  const removed = [...before.entries()].filter(([id]) => !after.has(id)).map(([, c]) => c);
  return { added: added.sort(byKindThenTarget), removed: removed.sort(byKindThenTarget) };
}
var run2 = promisify2(execFile3);
var COMMENT = /^\s*(?:\/\/|\/\*|\*\s)/;
var TEST_FILE2 = /\.(?:test|spec|e2e)\.[^/]+$|(?:^|\/)__tests__\/|(?:^|\/)tests?\/[^/]+\.[^/]+$/;
var PATTERNS = [
  { kind: "network", pattern: /\bfetch\s*\(/, label: "fetch()" },
  { kind: "network", pattern: /\b(?:http|https)\.(?:get|request)\s*\(/, label: "http request" },
  { kind: "network", pattern: /\bnew\s+WebSocket\s*\(/, label: "WebSocket" },
  { kind: "env", pattern: /\bprocess\.env\b/, label: "process.env" },
  {
    kind: "process",
    pattern: /\b(?:exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\(/,
    label: "child process"
  },
  {
    kind: "fs.write",
    pattern: /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream)\s*\(/,
    label: "file write"
  },
  {
    kind: "fs.read",
    pattern: /\b(?:readFile|readFileSync|createReadStream)\s*\(/,
    label: "file read"
  }
];
function parseDiff(output) {
  const result = /* @__PURE__ */ new Map();
  let file;
  let lineNum = 0;
  for (const raw of output.split("\n")) {
    const fm = raw.match(/^diff --git a\/.+ b\/(.+)$/);
    if (fm?.[1]) {
      file = fm[1];
      continue;
    }
    const hm = raw.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (hm?.[1]) {
      lineNum = Number.parseInt(hm[1], 10);
      continue;
    }
    if (raw.startsWith("+") && !raw.startsWith("+++") && file) {
      let list = result.get(file);
      if (!list) {
        list = [];
        result.set(file, list);
      }
      list.push({ line: lineNum, code: raw.slice(1) });
      lineNum++;
    }
  }
  return result;
}
async function findUntested(cwd, baseCommit, headEvents) {
  const { stdout } = await run2("git", ["diff", "--unified=0", baseCommit], {
    cwd,
    maxBuffer: 16 * 1024 * 1024
  });
  const fileChanges = parseDiff(stdout);
  const { stdout: untrackedList } = await run2(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    { cwd }
  );
  for (const relFile of untrackedList.split("\n").filter(Boolean)) {
    if (fileChanges.has(relFile)) continue;
    try {
      const content = readFileSync4(path4.join(cwd, relFile), "utf8");
      const lines = content.split("\n").map((code, i) => ({ line: i + 1, code }));
      fileChanges.set(relFile, lines);
    } catch {
    }
  }
  const tested = /* @__PURE__ */ new Set();
  for (const event of headEvents) {
    if (event.source.file) tested.add(`${event.source.file}|${event.kind}`);
  }
  const results = [];
  for (const [file, lines] of fileChanges) {
    if (TEST_FILE2.test(file)) continue;
    for (const { line, code } of lines) {
      if (COMMENT.test(code)) continue;
      for (const { kind, pattern, label } of PATTERNS) {
        if (pattern.test(code)) {
          if (!tested.has(`<root>/${file}|${kind}`)) {
            results.push({ file, line, code: code.trim(), kind, label });
          }
          break;
        }
      }
    }
  }
  return results;
}
var REPORT_SCHEMA_VERSION = 1;
function capabilityKey(event) {
  const origin = event.source.package ?? event.source.file ?? "unknown";
  return `${event.kind}|${event.target}|${origin}`;
}
function preloadUrl() {
  const beside = new URL("./preload.js", import.meta.url);
  if (existsSync2(fileURLToPath(beside))) return beside.href;
  return new URL("../dist/preload.js", import.meta.url).href;
}
function watcherEnv(outDir, root, base = process.env) {
  const flag = `--import=${preloadUrl()}`;
  return {
    ...base,
    NODE_OPTIONS: `${base.NODE_OPTIONS ?? ""} ${flag}`.trim(),
    GHOSTDIFF_OUT: outDir,
    GHOSTDIFF_ROOT: root
  };
}
async function readEvents(outDir) {
  const files = (await readdir(outDir).catch(() => [])).filter((f) => f.endsWith(".ndjson"));
  const byKey = /* @__PURE__ */ new Map();
  for (const file of files) {
    const text = await readFile(path5.join(outDir, file), "utf8");
    for (const line of text.split("\n")) {
      if (!line) continue;
      try {
        const event = JSON.parse(line);
        byKey.set(capabilityKey(event), event);
      } catch {
      }
    }
  }
  return [...byKey.entries()].sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0).map(([, e]) => e);
}
async function watch(command, options = {}) {
  const cwd = options.cwd ?? process.cwd();
  const outDir = await mkdtemp(path5.join(os.tmpdir(), "ghostdiff-"));
  try {
    const env = watcherEnv(outDir, options.root ?? cwd, options.env);
    const child = spawn(command, { cwd, env, shell: true, stdio: options.stdio ?? "inherit" });
    let output = "";
    child.stdout?.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr?.on("data", (chunk) => {
      output += chunk;
    });
    const exitCode = await new Promise((resolve, reject) => {
      child.on("error", reject);
      child.on("close", (code) => resolve(code ?? 1));
    });
    return { exitCode, events: await readEvents(outDir), output };
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
}
var ASSERTION = /\bexpect\s*\(|\bexpect\.(?:assertions|hasAssertions)\b|\bassert(?:\.\w+)?\s*\(|\bt\.(?:is|not|deepEqual|true|false|truthy|falsy|throws|equal|ok|same|match)\s*\(|\.should\b/;
var SKIP = /\b(?:it|test|describe|suite|context|bench)\s*\.\s*(?:skip|todo)\b|\b(?:xit|xtest|xdescribe|xcontext)\s*\(/;
var SKIP_SOMETIMES = /\b(?:it|test|describe|suite)\s*\.\s*(?:skipIf|runIf)\b|\bthis\.skip\s*\(|\bt\.skip\s*\(|\bctx\.skip\s*\(/;
var ONLY = /\b(?:it|test|describe|suite|context)\s*\.\s*only\s*\(|\b(?:fit|fdescribe)\s*\(/;
var TEST_ENV = /process\.env\.(?:VITEST\w*|JEST_WORKER_ID|MOCHA\w*|NODE_TEST_CONTEXT)\b|process\.env\.NODE_ENV\s*[!=]==?\s*["'`]test["'`]|["'`]test["'`]\s*[!=]==?\s*process\.env\.NODE_ENV|import\.meta\.env\.(?:VITEST|MODE\s*[!=]==?\s*["'`]test)|\btypeof\s+(?:jest|vi|describe|it)\s*[!=]==?/;
var CONFIG_FILE = /(?:^|\/)(?:vitest|vite|jest|playwright)\.config\.[^/]+$|(?:^|\/)package\.json$/;
var CONFIG_WEAKENING = /passWithNoTests|testPathIgnorePatterns|modulePathIgnorePatterns|\bexclude\s*:|--exclude\b|\bbail\s*:\s*0|\bretry\s*:\s*[1-9]|\bretries\s*:\s*[1-9]|--testNamePattern|--grep-invert/;
var COMMENT2 = /^\s*(?:\/\/|\/\*|\*\s|\*$)/;
function parseCheck(code) {
  const m = code.match(/\bexpect\s*\(/);
  if (!m || m.index === void 0) return void 0;
  let depth = 0;
  for (let i = m.index + m[0].length - 1; i < code.length; i++) {
    if (code[i] === "(") depth++;
    else if (code[i] === ")" && --depth === 0) {
      const rest = code.slice(i + 1).match(/^((?:\s*\.\s*[A-Za-z_$][\w$]*)+)\s*\((.+)\)\s*;?\s*$/);
      if (!rest?.[1] || !rest[2]) return void 0;
      const squash = (t) => t.replace(/\s+/g, "");
      return {
        subject: squash(code.slice(m.index, i + 1)),
        matcher: squash(rest[1]),
        value: squash(rest[2])
      };
    }
  }
  return void 0;
}
function stripStrings(code) {
  return code.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
}
function isCode(code) {
  return code.trim() !== "" && !COMMENT2.test(code);
}
function finding(rule, severity, file, message, at) {
  const result = { rule, severity, file, message };
  if (at) {
    result.line = at.line;
    result.code = at.code.trim();
  }
  return result;
}
function findWeakenedTests(changes) {
  const results = [];
  const sourceChanged = changes.some(
    (c) => c.status !== "deleted" && !TEST_FILE.test(c.file) && /\.[cm]?[jt]sx?$/.test(c.file)
  );
  for (const change of changes) {
    const { file } = change;
    const isTest = TEST_FILE.test(file);
    const isSnapshot = /\.snap$/.test(file) || /(?:^|\/)__snapshots__\//.test(file);
    if (change.status === "deleted" && (isTest || isSnapshot)) {
      results.push(
        finding(
          "test-file-deleted",
          "high",
          file,
          isSnapshot ? "Snapshot file deleted." : "Test file deleted."
        )
      );
      continue;
    }
    if (isSnapshot) {
      if (sourceChanged && change.status === "modified") {
        const first = change.hunks[0];
        results.push(
          finding(
            "snapshot-updated",
            "medium",
            file,
            "Saved snapshots were changed together with the code they check: make sure the new output is right, not just accepted.",
            first ? { line: first.newStart, code: first.added[0]?.code ?? "" } : void 0
          )
        );
      }
      continue;
    }
    if (isTest) {
      let removedChecks = 0;
      let addedChecks = 0;
      let firstRemoved;
      for (const hunk of change.hunks) {
        const removedHere = hunk.removed.filter(
          (l) => isCode(l.code) && ASSERTION.test(stripStrings(l.code))
        );
        const addedHere = hunk.added.filter(
          (l) => isCode(l.code) && ASSERTION.test(stripStrings(l.code))
        );
        removedChecks += removedHere.length;
        addedChecks += addedHere.length;
        if (!firstRemoved && removedHere[0]) {
          firstRemoved = { line: hunk.newStart, code: removedHere[0].code };
        }
        if (sourceChanged) {
          for (const old of removedHere) {
            const before = parseCheck(old.code);
            if (!before) continue;
            const now = addedHere.find((l) => {
              const after = parseCheck(l.code);
              return after?.subject === before.subject && after.matcher === before.matcher && after.value !== before.value;
            });
            if (now) {
              results.push(
                finding(
                  "expectation-changed",
                  "medium",
                  file,
                  `Expected value changed: was \`${old.code.trim()}\`. Check the code was fixed, not the test bent to fit it.`,
                  now
                )
              );
            }
          }
        }
        for (const line of hunk.added) {
          if (!isCode(line.code)) continue;
          const bare = stripStrings(line.code);
          if (SKIP.test(bare)) {
            results.push(finding("test-skipped", "high", file, "Test switched off.", line));
          } else if (SKIP_SOMETIMES.test(bare)) {
            results.push(
              finding(
                "test-skipped-sometimes",
                "medium",
                file,
                "Test skipped in some conditions: check those conditions are really needed.",
                line
              )
            );
          } else if (ONLY.test(bare)) {
            results.push(
              finding(
                "test-only",
                "high",
                file,
                "`.only` makes every other test in the file stop running.",
                line
              )
            );
          }
        }
      }
      if (removedChecks > addedChecks && change.status !== "added") {
        const lost = removedChecks - addedChecks;
        results.push(
          finding(
            "checks-removed",
            "high",
            file,
            `${lost} check${lost === 1 ? "" : "s"} removed (${removedChecks} removed, ${addedChecks} added).`,
            firstRemoved
          )
        );
      }
      continue;
    }
    if (CONFIG_FILE.test(file)) {
      for (const hunk of change.hunks) {
        for (const line of hunk.added) {
          if (isCode(line.code) && CONFIG_WEAKENING.test(line.code)) {
            results.push(
              finding(
                "test-config-weakened",
                "medium",
                file,
                "Test settings changed in a way that can hide failing or skipped tests.",
                line
              )
            );
          }
        }
      }
      continue;
    }
    if (/\.[cm]?[jt]sx?$/.test(file)) {
      for (const hunk of change.hunks) {
        for (const line of hunk.added) {
          if (isCode(line.code) && TEST_ENV.test(line.code)) {
            results.push(
              finding(
                "test-special-case",
                "high",
                file,
                "Code acts differently when tests are running, so tests may pass while real use fails.",
                line
              )
            );
          }
        }
      }
    }
  }
  return results;
}
var run3 = promisify3(execFile4);
async function git(args, cwd) {
  const { stdout } = await run3("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
  return stdout.trim();
}
async function resolveRef(ref, cwd) {
  for (const candidate of [ref, `origin/${ref}`]) {
    try {
      return await git(["rev-parse", "--verify", "--quiet", `${candidate}^{commit}`], cwd);
    } catch {
    }
  }
  throw new Error(`Can't find "${ref}" in this repository. Try a branch name or commit.`);
}
function readJson(file) {
  try {
    return JSON.parse(readFileSync5(file, "utf8"));
  } catch {
    return void 0;
  }
}
function detectPackageManager(dir, root) {
  for (let at = dir; ; at = path6.dirname(at)) {
    if (existsSync3(path6.join(at, "pnpm-lock.yaml"))) return "pnpm";
    if (existsSync3(path6.join(at, "yarn.lock"))) return "yarn";
    if (existsSync3(path6.join(at, "bun.lock")) || existsSync3(path6.join(at, "bun.lockb")))
      return "bun";
    if (existsSync3(path6.join(at, "package-lock.json"))) return "npm";
    if (at === root || path6.dirname(at) === at) break;
  }
  const declared = readJson(path6.join(root, "package.json"))?.packageManager;
  const name = typeof declared === "string" ? declared.split("@")[0] : void 0;
  return name === "pnpm" || name === "yarn" || name === "bun" ? name : "npm";
}
function installCommand(root, pm) {
  const pkg = readJson(path6.join(root, "package.json"));
  const hasLockfile = ["pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package-lock.json"].map((f) => path6.join(root, f)).some((f) => existsSync3(f));
  const hasDeps = ["dependencies", "devDependencies", "optionalDependencies"].some(
    (k) => pkg?.[k] && Object.keys(pkg[k]).length > 0
  );
  if (!hasLockfile && !hasDeps) return void 0;
  if (!hasLockfile) return `${pm} install`;
  switch (pm) {
    case "pnpm":
      return "pnpm install --frozen-lockfile";
    case "yarn":
      return existsSync3(path6.join(root, ".yarnrc.yml")) ? "yarn install --immutable" : "yarn install --frozen-lockfile";
    case "bun":
      return "bun install --frozen-lockfile";
    default:
      return "npm ci";
  }
}
function shell(command, cwd) {
  return new Promise((resolve, reject) => {
    const child = spawn2(command, { cwd, shell: true, stdio: ["ignore", "pipe", "pipe"] });
    let output = "";
    child.stdout.on("data", (chunk) => {
      output += chunk;
    });
    child.stderr.on("data", (chunk) => {
      output += chunk;
    });
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, output }));
  });
}
async function compare(options) {
  const progress = options.onProgress ?? (() => {
  });
  const cwd = realpathSync(options.cwd ?? process.cwd());
  const root = realpathSync(await git(["rev-parse", "--show-toplevel"], cwd));
  const subdir = path6.relative(root, cwd);
  const baseCommit = await resolveRef(options.baseRef, root);
  const pm = detectPackageManager(cwd, root);
  const command = options.command ?? `${pm} test`;
  const worktree = await mkdtemp2(path6.join(os2.tmpdir(), "ghostdiff-base-"));
  try {
    progress(`Checking out ${options.baseRef} (${baseCommit.slice(0, 7)}) in a temporary folder\u2026`);
    await git(["worktree", "add", "--detach", "--force", worktree, baseCommit], root);
    const baseCwd = path6.join(worktree, subdir);
    const install = options.install === false ? void 0 : installCommand(worktree, pm);
    if (install) {
      progress(`Installing dependencies for ${options.baseRef} (${install})\u2026`);
      const result = await shell(install, worktree);
      if (result.code !== 0) {
        throw new Error(
          `"${install}" failed on ${options.baseRef}:
${result.output.slice(-2e3)}`
        );
      }
    }
    progress(`Running "${command}" on ${options.baseRef}\u2026`);
    const base = await watch(command, { cwd: baseCwd, root: worktree, stdio: "pipe" });
    progress(`Running "${command}" on your changes\u2026`);
    const head = await watch(command, { cwd, root, stdio: "pipe" });
    progress("Checking dependencies, untested code, tests and API calls\u2026");
    const changes = await readChanges(root, baseCommit);
    const [newDeps, untested, madeUpApis] = await Promise.all([
      checkNewDeps(worktree, root, pm),
      findUntested(root, baseCommit, head.events),
      findMadeUpApis(root, changes)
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
      madeUpApis
    };
  } finally {
    await git(["worktree", "remove", "--force", worktree], root).catch(() => {
    });
    await rm2(worktree, { recursive: true, force: true });
    await git(["worktree", "prune"], root).catch(() => {
    });
  }
}
var KIND_LABEL = {
  network: "Network",
  env: "Secret",
  "fs.read": "File read",
  "fs.write": "File write",
  process: "Program",
  module: "Package"
};
function shorten(text) {
  return text.replace(/^<root>\//, "");
}
function source(cap) {
  const s = cap.sources[0];
  if (!s) return "";
  const from = s.package ?? (s.file ? shorten(s.file) : "");
  const extra = cap.sources.length > 1 ? ` +${cap.sources.length - 1}` : "";
  return `${from}${extra}`;
}
function testLine(base, head) {
  const icon = (s) => s.exitCode === 0 ? "passed" : "failed";
  return `${base.label} ${icon(base)}, ${head.label} ${icon(head)}`;
}
var COMMENT_MARKER = "<!-- ghostdiff -->";
function mdTable(headers, rows) {
  const lines = [
    `| ${headers.join(" | ")} |`,
    `|${headers.map(() => "---").join("|")}|`,
    ...rows.map((r) => `| ${r.join(" | ")} |`)
  ];
  return lines.join("\n");
}
function mdCapabilities(caps) {
  return mdTable(
    ["Kind", "What", "From"],
    caps.map((c) => [KIND_LABEL[c.kind], `\`${shorten(c.target)}\``, `\`${source(c)}\``])
  );
}
function markdownReport(result) {
  const { diff } = result;
  const lines = [
    "## Ghostdiff",
    "",
    `**${result.baseRef}** (${result.baseCommit.slice(0, 7)}) \u2192 your changes \xB7 Tests: ${testLine(result.base, result.head)}`,
    ""
  ];
  if (diff.added.length === 0 && diff.removed.length === 0 && result.newDeps.length === 0 && result.untested.length === 0 && result.weakenedTests.length === 0 && result.madeUpApis.length === 0) {
    lines.push(`No new behavior: your changes do the same things as ${result.baseRef}.`);
  } else {
    if (diff.added.length > 0) {
      lines.push(
        `### New in your changes (${diff.added.length})`,
        "",
        mdCapabilities(diff.added),
        ""
      );
    }
    if (diff.removed.length > 0) {
      lines.push(
        `### No longer happens (${diff.removed.length})`,
        "",
        mdCapabilities(diff.removed),
        ""
      );
    }
  }
  if (result.newDeps.length > 0) {
    const rows = result.newDeps.map((d) => {
      let age = "";
      if (d.ageInDays !== void 0) {
        age = d.ageInDays < 7 ? `**${d.ageInDays} days**` : d.ageInDays < 365 ? `${Math.floor(d.ageInDays / 30)} months` : `${Math.floor(d.ageInDays / 365)} years`;
      }
      const scripts = d.hasInstallScripts ? `\`${d.scripts.join("`, `")}\`` : "";
      return [`\`${d.name}@${d.version}\``, age, scripts];
    });
    lines.push(
      "### New dependencies",
      "",
      mdTable(["Package", "Age", "Install scripts"], rows),
      ""
    );
  }
  if (result.untested.length > 0) {
    const rows = result.untested.map((u) => [`\`${shorten(u.file)}:${u.line}\``, `\`${u.label}\``]);
    lines.push("### Added but not tested", "", mdTable(["File", "Call"], rows), "");
  }
  if (result.weakenedTests.length > 0) {
    lines.push(
      `### Tests weakened (${result.weakenedTests.length})`,
      "",
      mdTable(["Where", "What"], result.weakenedTests.map(mdFinding)),
      ""
    );
  }
  if (result.madeUpApis.length > 0) {
    lines.push(
      `### Calls that don't exist (${result.madeUpApis.length})`,
      "",
      mdTable(["Where", "What"], result.madeUpApis.map(mdFinding)),
      ""
    );
  }
  if (result.base.exitCode !== 0 || result.head.exitCode !== 0) {
    lines.push(
      "> **Note:** tests that fail stop early, so some behavior may be missing from this report.",
      ""
    );
  }
  lines.push(
    "---",
    `<sub>Posted by <a href="https://github.com/ghostdiff/ghostdiff">Ghostdiff</a></sub>`,
    COMMENT_MARKER
  );
  return lines.join("\n");
}
function where(f) {
  return f.line === void 0 ? f.file : `${f.file}:${f.line}`;
}
function mdFinding(f) {
  const message = f.message.replace(/\|/g, "\\|");
  const code = f.code ? `<br>\`${f.code.replace(/\|/g, "\\|").replace(/`/g, "'")}\`` : "";
  return [`\`${where(f)}\``, `${f.severity === "high" ? "**High:** " : ""}${message}${code}`];
}
function jsonReport(result, toolVersion) {
  return {
    schemaVersion: REPORT_SCHEMA_VERSION,
    tool: "ghostdiff",
    toolVersion,
    baseRef: result.baseRef,
    baseCommit: result.baseCommit,
    command: result.command,
    tests: {
      base: { label: result.base.label, exitCode: result.base.exitCode },
      head: { label: result.head.label, exitCode: result.head.exitCode }
    },
    diff: {
      added: result.diff.added.map(serializeCap),
      removed: result.diff.removed.map(serializeCap)
    },
    newDeps: result.newDeps,
    untested: result.untested,
    weakenedTests: result.weakenedTests,
    madeUpApis: result.madeUpApis
  };
}
function serializeCap(c) {
  return { kind: c.kind, target: c.target, sources: c.sources };
}

// src/index.ts
function input(name, fallback) {
  return process.env[`INPUT_${name.toUpperCase().replace(/-/g, "_")}`] || fallback;
}
function log(msg) {
  process.stderr.write(`${msg}
`);
}
function setOutput(name, value) {
  const file = process.env.GITHUB_OUTPUT;
  if (file) appendFileSync(file, `${name}<<GHEOF
${value}
GHEOF
`);
}
async function ghApi(path7, options = {}) {
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const token = input("token", process.env.GITHUB_TOKEN);
  return fetch(`${api}${path7}`, {
    ...options,
    headers: {
      Accept: "application/vnd.github+json",
      Authorization: `Bearer ${token}`,
      "X-GitHub-Api-Version": "2022-11-28",
      ...options.headers
    }
  });
}
async function findComment(repo, prNumber) {
  let page = 1;
  while (page <= 10) {
    const res = await ghApi(`/repos/${repo}/issues/${prNumber}/comments?per_page=100&page=${page}`);
    if (!res.ok) break;
    const comments = await res.json();
    if (comments.length === 0) break;
    const found = comments.find((c) => c.body?.includes(COMMENT_MARKER));
    if (found) return found;
    page++;
  }
  return void 0;
}
async function upsertComment(repo, prNumber, body) {
  const existing = await findComment(repo, prNumber);
  if (existing) {
    await ghApi(`/repos/${repo}/issues/comments/${existing.id}`, {
      method: "PATCH",
      body: JSON.stringify({ body })
    });
    log("Updated existing Ghostdiff comment.");
  } else {
    await ghApi(`/repos/${repo}/issues/${prNumber}/comments`, {
      method: "POST",
      body: JSON.stringify({ body })
    });
    log("Posted Ghostdiff comment.");
  }
}
async function writeSummary(markdown) {
  const file = process.env.GITHUB_STEP_SUMMARY;
  if (file) appendFileSync(file, `${markdown}
`);
}
async function main() {
  const repo = process.env.GITHUB_REPOSITORY;
  const eventPath = process.env.GITHUB_EVENT_PATH;
  if (!repo || !eventPath) {
    log("::error::This action must run in a GitHub Actions environment.");
    process.exitCode = 1;
    return;
  }
  const event = JSON.parse(readFileSync6(eventPath, "utf8"));
  const prNumber = event.pull_request?.number ?? event.number;
  const baseRef = input("base-ref") ?? event.pull_request?.base?.ref ?? "main";
  const command = input("test-command") ?? "npm test";
  const doInstall = input("install") !== "false";
  const token = input("token", process.env.GITHUB_TOKEN);
  log(`Ghostdiff: comparing ${baseRef} \u2192 HEAD`);
  log(`Command: ${command}`);
  try {
    const result = await compare({
      baseRef,
      command,
      install: doInstall,
      onProgress: log
    });
    const md = markdownReport(result);
    const json = jsonReport(result, "0.1.0");
    const hasChanges = result.diff.added.length > 0 || result.diff.removed.length > 0 || result.newDeps.length > 0 || result.untested.length > 0 || result.weakenedTests.length > 0 || result.madeUpApis.length > 0;
    setOutput("has-changes", String(hasChanges));
    setOutput("json", JSON.stringify(json));
    await writeSummary(md);
    if (prNumber && token) {
      await upsertComment(repo, prNumber, md);
    } else {
      log("No PR number or token: skipping comment.");
      process.stdout.write(`${md}
`);
    }
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    log(`::error::Ghostdiff failed: ${msg}`);
    process.exitCode = 1;
  }
}
main();
