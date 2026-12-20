import { execFile } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { promisify } from "node:util";
import type { CapabilityEvent, CapabilityKind } from "./events.js";

const run = promisify(execFile);

export interface UntestedCall {
  file: string;
  line: number;
  code: string;
  kind: CapabilityKind;
  label: string;
}

const COMMENT = /^\s*(?:\/\/|\/\*|\*\s)/;
const TEST_FILE = /\.(?:test|spec|e2e)\.[^/]+$|(?:^|\/)__tests__\/|(?:^|\/)tests?\/[^/]+\.[^/]+$/;

const PATTERNS: { kind: CapabilityKind; pattern: RegExp; label: string }[] = [
  { kind: "network", pattern: /\bfetch\s*\(/, label: "fetch()" },
  { kind: "network", pattern: /\b(?:http|https)\.(?:get|request)\s*\(/, label: "http request" },
  { kind: "network", pattern: /\bnew\s+WebSocket\s*\(/, label: "WebSocket" },
  { kind: "env", pattern: /\bprocess\.env\b/, label: "process.env" },
  {
    kind: "process",
    pattern: /\b(?:exec|execSync|spawn|spawnSync|execFile|execFileSync)\s*\(/,
    label: "child process",
  },
  {
    kind: "fs.write",
    pattern: /\b(?:writeFile|writeFileSync|appendFile|appendFileSync|createWriteStream)\s*\(/,
    label: "file write",
  },
  {
    kind: "fs.read",
    pattern: /\b(?:readFile|readFileSync|createReadStream)\s*\(/,
    label: "file read",
  },
];

interface AddedLine {
  line: number;
  code: string;
}

export function parseDiff(output: string): Map<string, AddedLine[]> {
  const result = new Map<string, AddedLine[]>();
  let file: string | undefined;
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

export async function findUntested(
  cwd: string,
  baseCommit: string,
  headEvents: readonly CapabilityEvent[],
): Promise<UntestedCall[]> {
  const { stdout } = await run("git", ["diff", "--unified=0", baseCommit], {
    cwd,
    maxBuffer: 16 * 1024 * 1024,
  });

  const fileChanges = parseDiff(stdout);

  // Also scan untracked files (new files not yet staged)
  const { stdout: untrackedList } = await run(
    "git",
    ["ls-files", "--others", "--exclude-standard"],
    { cwd },
  );
  for (const relFile of untrackedList.split("\n").filter(Boolean)) {
    if (fileChanges.has(relFile)) continue;
    try {
      const content = readFileSync(path.join(cwd, relFile), "utf8");
      const lines = content.split("\n").map((code, i) => ({ line: i + 1, code }));
      fileChanges.set(relFile, lines);
    } catch {
      // skip files that can't be read
    }
  }

  const tested = new Set<string>();
  for (const event of headEvents) {
    if (event.source.file) tested.add(`${event.source.file}|${event.kind}`);
  }

  const results: UntestedCall[] = [];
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
