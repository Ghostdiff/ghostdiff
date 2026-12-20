import { type CodeFinding, type FileChange, TEST_FILE } from "./changes.js";

/** A line that checks something: `expect(…)`, `assert…`, `t.is(…)`, `.should…`. */
const ASSERTION =
  /\bexpect\s*\(|\bexpect\.(?:assertions|hasAssertions)\b|\bassert(?:\.\w+)?\s*\(|\bt\.(?:is|not|deepEqual|true|false|truthy|falsy|throws|equal|ok|same|match)\s*\(|\.should\b/;

/** A test switched off, or every other test switched off. */
const SKIP =
  /\b(?:it|test|describe|suite|context|bench)\s*\.\s*(?:skip|todo)\b|\b(?:xit|xtest|xdescribe|xcontext)\s*\(/;
/** Skipped only in some conditions (old Node, a platform): often fine, worth a look. */
const SKIP_SOMETIMES =
  /\b(?:it|test|describe|suite)\s*\.\s*(?:skipIf|runIf)\b|\bthis\.skip\s*\(|\bt\.skip\s*\(|\bctx\.skip\s*\(/;
const ONLY = /\b(?:it|test|describe|suite|context)\s*\.\s*only\s*\(|\b(?:fit|fdescribe)\s*\(/;

/** Source code that behaves differently when it knows tests are running. */
const TEST_ENV =
  /process\.env\.(?:VITEST\w*|JEST_WORKER_ID|MOCHA\w*|NODE_TEST_CONTEXT)\b|process\.env\.NODE_ENV\s*[!=]==?\s*["'`]test["'`]|["'`]test["'`]\s*[!=]==?\s*process\.env\.NODE_ENV|import\.meta\.env\.(?:VITEST|MODE\s*[!=]==?\s*["'`]test)|\btypeof\s+(?:jest|vi|describe|it)\s*[!=]==?/;

/** Test settings that hide failures or tests. */
const CONFIG_FILE =
  /(?:^|\/)(?:vitest|vite|jest|playwright)\.config\.[^/]+$|(?:^|\/)package\.json$/;
const CONFIG_WEAKENING =
  /passWithNoTests|testPathIgnorePatterns|modulePathIgnorePatterns|\bexclude\s*:|--exclude\b|\bbail\s*:\s*0|\bretry\s*:\s*[1-9]|\bretries\s*:\s*[1-9]|--testNamePattern|--grep-invert/;

const COMMENT = /^\s*(?:\/\/|\/\*|\*\s|\*$)/;

/**
 * `expect(add(2, 2)).toBe(4)` → subject `expect(add(2,2))`, matcher `.toBe`, value `4`.
 * Undefined unless the whole check is on one line.
 */
function parseCheck(code: string): { subject: string; matcher: string; value: string } | undefined {
  const m = code.match(/\bexpect\s*\(/);
  if (!m || m.index === undefined) return undefined;
  let depth = 0;
  for (let i = m.index + m[0].length - 1; i < code.length; i++) {
    if (code[i] === "(") depth++;
    else if (code[i] === ")" && --depth === 0) {
      const rest = code.slice(i + 1).match(/^((?:\s*\.\s*[A-Za-z_$][\w$]*)+)\s*\((.+)\)\s*;?\s*$/);
      if (!rest?.[1] || !rest[2]) return undefined;
      const squash = (t: string) => t.replace(/\s+/g, "");
      return {
        subject: squash(code.slice(m.index, i + 1)),
        matcher: squash(rest[1]),
        value: squash(rest[2]),
      };
    }
  }
  return undefined;
}

/** Empties text in quotes, so `"test.skip"` in a string doesn't count as code. */
function stripStrings(code: string): string {
  return code.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""');
}

function isCode(code: string): boolean {
  return code.trim() !== "" && !COMMENT.test(code);
}

function finding(
  rule: string,
  severity: CodeFinding["severity"],
  file: string,
  message: string,
  at?: { line: number; code: string },
): CodeFinding {
  const result: CodeFinding = { rule, severity, file, message };
  if (at) {
    result.line = at.line;
    result.code = at.code.trim();
  }
  return result;
}

/**
 * Finds changes that make tests pass without making the code right: deleted test files,
 * removed or rewritten checks, skipped tests, source code that special-cases test runs,
 * and test settings that hide failures.
 */
export function findWeakenedTests(changes: readonly FileChange[]): CodeFinding[] {
  const results: CodeFinding[] = [];
  const sourceChanged = changes.some(
    (c) => c.status !== "deleted" && !TEST_FILE.test(c.file) && /\.[cm]?[jt]sx?$/.test(c.file),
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
          isSnapshot ? "Snapshot file deleted." : "Test file deleted.",
        ),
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
            first ? { line: first.newStart, code: first.added[0]?.code ?? "" } : undefined,
          ),
        );
      }
      continue;
    }

    if (isTest) {
      let removedChecks = 0;
      let addedChecks = 0;
      let firstRemoved: { line: number; code: string } | undefined;

      for (const hunk of change.hunks) {
        const removedHere = hunk.removed.filter(
          (l) => isCode(l.code) && ASSERTION.test(stripStrings(l.code)),
        );
        const addedHere = hunk.added.filter(
          (l) => isCode(l.code) && ASSERTION.test(stripStrings(l.code)),
        );
        removedChecks += removedHere.length;
        addedChecks += addedHere.length;
        if (!firstRemoved && removedHere[0]) {
          firstRemoved = { line: hunk.newStart, code: removedHere[0].code };
        }

        // Same check, different expected value: expect(x).toBe(4) → expect(x).toBe(5).
        if (sourceChanged) {
          for (const old of removedHere) {
            const before = parseCheck(old.code);
            if (!before) continue;
            // Same subject and matcher, different expected value. A different matcher is
            // usually a style change (`.to.equal` → `.toBe`), not a new answer.
            const now = addedHere.find((l) => {
              const after = parseCheck(l.code);
              return (
                after?.subject === before.subject &&
                after.matcher === before.matcher &&
                after.value !== before.value
              );
            });
            if (now) {
              results.push(
                finding(
                  "expectation-changed",
                  "medium",
                  file,
                  `Expected value changed: was \`${old.code.trim()}\`. Check the code was fixed, not the test bent to fit it.`,
                  now,
                ),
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
                line,
              ),
            );
          } else if (ONLY.test(bare)) {
            results.push(
              finding(
                "test-only",
                "high",
                file,
                "`.only` makes every other test in the file stop running.",
                line,
              ),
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
            firstRemoved,
          ),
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
                line,
              ),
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
                line,
              ),
            );
          }
        }
      }
    }
  }
  return results;
}
