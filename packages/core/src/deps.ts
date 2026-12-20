import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

type PackageManager = "pnpm" | "yarn" | "bun" | "npm";

export interface DepFinding {
  name: string;
  version: string;
  publishedAt?: string;
  ageInDays?: number;
  hasInstallScripts: boolean;
  scripts: string[];
}

export function parsePnpmLock(content: string): Map<string, string> {
  const pkgs = new Map<string, string>();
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

    // v9: "  '@scope/name@version':" or "  name@version:"
    let m = line.match(/^ {2}'?(@[^@']+\/[^@']+|[^@'\s/]+)@([^':]+)'?:/);
    if (m?.[1] && m[2]) {
      pkgs.set(m[1], m[2]);
      continue;
    }
    // v6: "  /@scope/name/version:" or "  /name/version:"
    m = line.match(/^ {2}\/(@[^/]+\/[^/]+|[^/]+)\/([^/:]+):/);
    if (m?.[1] && m[2]) pkgs.set(m[1], m[2]);
  }
  return pkgs;
}

export function parseNpmLock(content: string): Map<string, string> {
  const data = JSON.parse(content) as { packages?: Record<string, { version?: string }> };
  const pkgs = new Map<string, string>();
  for (const [key, value] of Object.entries(data.packages ?? {})) {
    if (!key) continue;
    const name = key.replace(/^.*node_modules\//, "");
    if (name && value.version) pkgs.set(name, value.version);
  }
  return pkgs;
}

export function parseYarnLock(content: string): Map<string, string> {
  const pkgs = new Map<string, string>();
  let currentName: string | undefined;
  for (const line of content.split("\n")) {
    if (!line.startsWith(" ") && line.includes("@")) {
      const m = line.match(/^"?(@[^@"\s]+\/[^@"\s]+|[^@"\s]+)@/);
      if (m?.[1]) currentName = m[1];
    }
    const ver = line.match(/^\s+version:?\s+"?([^"\s]+)/);
    if (ver?.[1] && currentName) {
      pkgs.set(currentName, ver[1]);
      currentName = undefined;
    }
  }
  return pkgs;
}

function lockfileName(pm: PackageManager): string {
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

function readLockfile(dir: string, pm: PackageManager): Map<string, string> {
  const file = path.join(dir, lockfileName(pm));
  if (!existsSync(file)) return new Map();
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

function registryUrl(name: string, suffix = ""): string {
  const encoded = name.startsWith("@")
    ? `@${encodeURIComponent(name.slice(1))}`
    : encodeURIComponent(name);
  return `https://registry.npmjs.org/${encoded}${suffix}`;
}

const INSTALL_HOOKS = ["preinstall", "install", "postinstall"];

async function queryRegistry(
  name: string,
  version: string,
): Promise<Omit<DepFinding, "name" | "version">> {
  const timeout = 5_000;
  try {
    const [verRes, metaRes] = await Promise.all([
      fetch(registryUrl(name, `/${version}`), { signal: AbortSignal.timeout(timeout) }),
      fetch(registryUrl(name), { signal: AbortSignal.timeout(timeout) }),
    ]);

    let hasInstallScripts = false;
    let scripts: string[] = [];
    if (verRes.ok) {
      const data = (await verRes.json()) as { scripts?: Record<string, string> };
      const pkgScripts = data.scripts;
      if (pkgScripts) {
        scripts = INSTALL_HOOKS.filter((s) => pkgScripts[s]);
        hasInstallScripts = scripts.length > 0;
      }
    }

    let publishedAt: string | undefined;
    let ageInDays: number | undefined;
    if (metaRes.ok) {
      const meta = (await metaRes.json()) as { time?: Record<string, string> };
      if (meta.time?.[version]) {
        publishedAt = meta.time[version];
        ageInDays = Math.floor((Date.now() - new Date(publishedAt).getTime()) / 86_400_000);
      }
    }

    const result: Omit<DepFinding, "name" | "version"> = { hasInstallScripts, scripts };
    if (publishedAt !== undefined) result.publishedAt = publishedAt;
    if (ageInDays !== undefined) result.ageInDays = ageInDays;
    return result;
  } catch {
    return { hasInstallScripts: false, scripts: [] };
  }
}

export async function checkNewDeps(
  baseDir: string,
  headDir: string,
  pm: PackageManager,
): Promise<DepFinding[]> {
  const basePkgs = readLockfile(baseDir, pm);
  const headPkgs = readLockfile(headDir, pm);

  const newPkgs: { name: string; version: string }[] = [];
  for (const [name, version] of headPkgs) {
    if (!basePkgs.has(name)) newPkgs.push({ name, version });
  }

  return Promise.all(
    newPkgs.map(async (pkg) => {
      const info = await queryRegistry(pkg.name, pkg.version);
      return { ...pkg, ...info };
    }),
  );
}
