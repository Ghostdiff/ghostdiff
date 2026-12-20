// Files whose contents are secrets. Reading one is worth a line in the report even when
// the read is inside the project; ordinary reads are not recorded at all.

const SECRET_NAMES = new Set([
  ".npmrc",
  ".yarnrc.yml",
  ".netrc",
  ".pypirc",
  ".git-credentials",
  ".pgpass",
  "id_rsa",
  "id_ecdsa",
  "id_ed25519",
  "id_dsa",
]);

const HARMLESS_ENV = /\.(?:example|sample|template|dist|defaults)$/;

// Checked against normalized paths (`~/…`), so they work for any user's home.
const SECRET_DIRS = [
  "~/.ssh/",
  "~/.aws/",
  "~/.gnupg/",
  "~/.kube/",
  "~/.azure/",
  "~/.config/gh/",
  "~/.config/gcloud/",
  "~/.docker/",
  "~/Library/Keychains/",
];

const SECRET_FILES = new Set(["/etc/passwd", "/etc/shadow"]);

export function isSensitive(normalized: string): boolean {
  if (SECRET_FILES.has(normalized)) return true;
  if (SECRET_DIRS.some((dir) => normalized.startsWith(dir))) return true;
  const name = normalized.slice(normalized.lastIndexOf("/") + 1);
  if (SECRET_NAMES.has(name)) return true;
  if ((name === ".env" || name.startsWith(".env.")) && !HARMLESS_ENV.test(name)) return true;
  return /\.(?:pem|key|p12|pfx)$/.test(name);
}
