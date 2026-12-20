// src/index.ts
import { appendFileSync, readFileSync as readFileSync4 } from "fs";

// ../core/dist/index.js
import { execFile as execFile2, spawn as spawn2 } from "child_process";
import { existsSync as existsSync3, readFileSync as readFileSync3, realpathSync } from "fs";
import { mkdtemp as mkdtemp2, rm as rm2 } from "fs/promises";
import os2 from "os";
import path4 from "path";
import { promisify as promisify2 } from "util";
import { existsSync, readFileSync } from "fs";
import path from "path";
import { execFile } from "child_process";
import { readFileSync as readFileSync2 } from "fs";
import path2 from "path";
import { promisify } from "util";
import { spawn } from "child_process";
import { existsSync as existsSync2 } from "fs";
import { mkdtemp, readdir, readFile, rm } from "fs/promises";
import os from "os";
import path3 from "path";
import { fileURLToPath } from "url";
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
  const file = path.join(dir, lockfileName(pm));
  if (!existsSync(file)) return /* @__PURE__ */ new Map();
  const content = readFileSync(file, "utf8");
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
var run = promisify(execFile);
var COMMENT = /^\s*(?:\/\/|\/\*|\*\s)/;
var TEST_FILE = /\.(?:test|spec|e2e)\.[^/]+$|(?:^|\/)__tests__\/|(?:^|\/)tests?\/[^/]+\.[^/]+$/;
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
  const { stdout } = await run("git", ["diff", "--unified=0", baseCommit], {
    cwd,
    maxBuffer: 16 * 1024 * 1024
  });
  const fileChanges = parseDiff(stdout);
  const { stdout: untrackedList } = await run(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    { cwd }
  );
  for (const relFile of untrackedList.split("\n").filter(Boolean)) {
    if (fileChanges.has(relFile)) continue;
    try {
      const content = readFileSync2(path2.join(cwd, relFile), "utf8");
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
    if (TEST_FILE.test(file)) continue;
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
    const text = await readFile(path3.join(outDir, file), "utf8");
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
  const outDir = await mkdtemp(path3.join(os.tmpdir(), "ghostdiff-"));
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
var run2 = promisify2(execFile2);
async function git(args, cwd) {
  const { stdout } = await run2("git", args, { cwd, maxBuffer: 16 * 1024 * 1024 });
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
    return JSON.parse(readFileSync3(file, "utf8"));
  } catch {
    return void 0;
  }
}
function detectPackageManager(dir, root) {
  for (let at = dir; ; at = path4.dirname(at)) {
    if (existsSync3(path4.join(at, "pnpm-lock.yaml"))) return "pnpm";
    if (existsSync3(path4.join(at, "yarn.lock"))) return "yarn";
    if (existsSync3(path4.join(at, "bun.lock")) || existsSync3(path4.join(at, "bun.lockb")))
      return "bun";
    if (existsSync3(path4.join(at, "package-lock.json"))) return "npm";
    if (at === root || path4.dirname(at) === at) break;
  }
  const declared = readJson(path4.join(root, "package.json"))?.packageManager;
  const name = typeof declared === "string" ? declared.split("@")[0] : void 0;
  return name === "pnpm" || name === "yarn" || name === "bun" ? name : "npm";
}
function installCommand(root, pm) {
  const pkg = readJson(path4.join(root, "package.json"));
  const hasLockfile = ["pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package-lock.json"].map((f) => path4.join(root, f)).some((f) => existsSync3(f));
  const hasDeps = ["dependencies", "devDependencies", "optionalDependencies"].some(
    (k) => pkg?.[k] && Object.keys(pkg[k]).length > 0
  );
  if (!hasLockfile && !hasDeps) return void 0;
  if (!hasLockfile) return `${pm} install`;
  switch (pm) {
    case "pnpm":
      return "pnpm install --frozen-lockfile";
    case "yarn":
      return existsSync3(path4.join(root, ".yarnrc.yml")) ? "yarn install --immutable" : "yarn install --frozen-lockfile";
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
  const subdir = path4.relative(root, cwd);
  const baseCommit = await resolveRef(options.baseRef, root);
  const pm = detectPackageManager(cwd, root);
  const command = options.command ?? `${pm} test`;
  const worktree = await mkdtemp2(path4.join(os2.tmpdir(), "ghostdiff-base-"));
  try {
    progress(`Checking out ${options.baseRef} (${baseCommit.slice(0, 7)}) in a temporary folder\u2026`);
    await git(["worktree", "add", "--detach", "--force", worktree, baseCommit], root);
    const baseCwd = path4.join(worktree, subdir);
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
    progress("Checking for new dependencies and untested code\u2026");
    const [newDeps, untested] = await Promise.all([
      checkNewDeps(worktree, root, pm),
      findUntested(root, baseCommit, head.events)
    ]);
    return {
      baseRef: options.baseRef,
      baseCommit,
      command,
      base: { label: options.baseRef, ...base },
      head: { label: "your changes", ...head },
      diff: diffEvents(base.events, head.events),
      newDeps,
      untested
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
  if (diff.added.length === 0 && diff.removed.length === 0 && result.newDeps.length === 0 && result.untested.length === 0) {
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
    untested: result.untested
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
async function ghApi(path5, options = {}) {
  const api = process.env.GITHUB_API_URL ?? "https://api.github.com";
  const token = input("token", process.env.GITHUB_TOKEN);
  return fetch(`${api}${path5}`, {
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
  const event = JSON.parse(readFileSync4(eventPath, "utf8"));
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
    const hasChanges = result.diff.added.length > 0 || result.diff.removed.length > 0 || result.newDeps.length > 0 || result.untested.length > 0;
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
