import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface DiffLine {
  /** Line number: in the new file for added lines, in the old file for removed lines. */
  line: number;
  code: string;
}

export interface Hunk {
  /** First line of the hunk in the new file (where a finding about it points). */
  newStart: number;
  removed: DiffLine[];
  added: DiffLine[];
}

export interface FileChange {
  /** Path relative to the repository root, as it is in your changes. */
  file: string;
  status: "added" | "modified" | "deleted";
  hunks: Hunk[];
}

/** A finding about a line of changed code. */
export interface CodeFinding {
  /** What was found, e.g. `test-skipped` or `missing-export`. */
  rule: string;
  severity: "high" | "medium";
  file: string;
  line?: number;
  code?: string;
  /** One sentence for people. */
  message: string;
}

export const TEST_FILE =
  /\.(?:test|spec|e2e)\.[^/]+$|(?:^|\/)__tests__\/|(?:^|\/)tests?\/[^/]+\.[^/]+$/;

/** Parses `git diff --unified=0` output: added and removed lines per file and hunk. */
export function parseChanges(output: string): FileChange[] {
  const files: FileChange[] = [];
  let current: FileChange | undefined;
  let hunk: Hunk | undefined;
  let oldLine = 0;
  let newLine = 0;
  let inHeader = false;

  for (const raw of output.split("\n")) {
    const fm = raw.match(/^diff --git a\/(.+) b\/(.+)$/);
    if (fm?.[2]) {
      current = { file: fm[2], status: "modified", hunks: [] };
      files.push(current);
      hunk = undefined;
      inHeader = true;
      continue;
    }
    if (!current) continue;
    if (inHeader) {
      if (raw.startsWith("new file mode")) current.status = "added";
      else if (raw.startsWith("deleted file mode")) current.status = "deleted";
      else if (raw.startsWith("--- a/") && current.status === "deleted") {
        // A deleted file keeps its old path.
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

/**
 * Every change between `baseCommit` and the working tree: committed, uncommitted and
 * new files that git doesn't track yet.
 */
export async function readChanges(cwd: string, baseCommit: string): Promise<FileChange[]> {
  const { stdout } = await run("git", ["diff", "--unified=0", "--no-renames", baseCommit], {
    cwd,
    maxBuffer: 64 * 1024 * 1024,
  });
  const changes = parseChanges(stdout);
  const known = new Set(changes.map((c) => c.file));

  const { stdout: untracked } = await run("git", ["ls-files", "--others", "--exclude-standard"], {
    cwd,
    maxBuffer: 16 * 1024 * 1024,
  });
  for (const file of untracked.split("\n").filter(Boolean)) {
    if (known.has(file)) continue;
    try {
      const content = readFileSync(path.join(cwd, file), "utf8");
      const added = content.split("\n").map((code, i) => ({ line: i + 1, code }));
      changes.push({ file, status: "added", hunks: [{ newStart: 1, removed: [], added }] });
    } catch {
      // unreadable (a folder, a socket, a binary we can't decode): skip
    }
  }
  return changes;
}
