# Ghostdiff — build plan

**See the changes your diff doesn't show.** Ghostdiff runs a project's tests on the base branch and on a pull request, records what the code actually does (network, secrets, files, processes, packages), and reports what's new.

## Packages

| Package            | Users install / use                | What it does                                                                          |
| ------------------ | ---------------------------------- | ------------------------------------------------------------------------------------- |
| `@ghostdiff/core`  | internal, used by the other three  | Engine: runs tests, records what the code does, compares, scores risk, writes reports |
| `ghostdiff` (CLI)  | `npx ghostdiff diff main`          | Run locally or in any CI                                                              |
| `@ghostdiff/mcp`   | MCP config in Claude Code / Cursor | Lets AI agents check their own changes before opening a PR                            |
| `ghostdiff/action` | `uses: ghostdiff/action@v1`        | Runs on every PR and posts the report as a comment (published from GitHub, not npm)   |

## How the engine works

1. **Two copies:** git worktrees of the base ref and the PR head; install dependencies in each.
2. **Run tests while watching:** run the normal test command in both with a preloaded Node watcher (`NODE_OPTIONS=--import`). It records:
   - network — hosts contacted (`fetch`/undici, `http`, `https`, `net`, `tls`, DNS)
   - secrets — environment variables read
   - files — writes outside the project, reads of sensitive files (`.env`, `~/.ssh`)
   - processes — shell commands and child processes
   - packages — which packages load at runtime
     Each event records which file or package caused it (first stack frame outside Node internals).
3. **Normalize:** strip nondeterminism (ports, temp paths, timestamps, random IDs).
4. **Diff:** what's new in head vs. base.
5. **Extra checks:**
   - New dependencies: lockfile diff + npm registry lookup (publish age, install scripts).
   - Static scan of the diff for newly added network/file/shell/env calls → "added but not exercised by tests".
6. **Score risk:** new external host = high, secret read = high, package published < 7 days ago = high, new shell command = medium, …
7. **Reports:** terminal, Markdown (PR comment), JSON (stable, versioned schema), SARIF (GitHub code scanning, Snyk, and other security tools).
8. **Config** (`ghostdiff.config.ts`): allowed hosts, expected secrets, which severities fail the check.

## Version 1 scope

**In:** Node.js/TypeScript projects; any Node test runner (Vitest, Jest, node:test, Mocha); capability diff; dependency checks; "added but not tested" detection.

**Later:** behavior diff (function results, API responses); affected-test selection; Python; sandboxing for untrusted code.

## Build order

| Step                             | Goal                                                             | Done when                                                     |
| -------------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------- |
| 0. Setup ✅                      | Monorepo: pnpm + Turborepo, TypeScript, Vitest, Changesets, CI   | `pnpm build` and `pnpm test` pass                             |
| 1. Watcher (riskiest — first) ✅ | Record network/secrets/files/processes for one test run          | Works on 3 real OSS projects, including Vitest worker threads |
| 2. Compare ✅                    | Run base and head, diff                                          | `npx ghostdiff diff main` prints a report                     |
| 3. Extra checks ✅               | Dependency checks + "added but not tested"                       | Catches a new package and an untested `fetch`                 |
| 4. Reports + Action ✅           | Markdown, JSON, SARIF; Action posts one self-updating PR comment | Works on a test repo's PRs                                    |
| 5. MCP server ✅                 | `ghostdiff_run`, `ghostdiff_explain` tools                       | Claude Code can check its own change                          |
| 6. Real-world test ✅            | 20 real PRs, incl. re-created npm attacks                        | < 1 noisy finding per PR on average                           |
| 7. Launch ✅                     | Docs, README demo GIF, poll results                              | Post on X, Reddit, Hacker News                                |

**Targets:** setup < 5 minutes; runtime < 2x the normal test time; short, trustworthy reports.

## Safety rule

Ghostdiff runs the PR's code. The Action runs only on `pull_request` (forks get no secrets) and never on `pull_request_target`. The watcher observes; it is not a sandbox — the README says so.

## Decisions

- License: MIT
- Tooling: pnpm workspaces + Turborepo, TypeScript 7, Node 22+, tsup, Vitest, Changesets, Biome (lint + format)
- Type declarations come from `tsc` (`tsconfig.build.json`), not tsup: tsup's dts step needs the TypeScript compiler API, which TypeScript 7 no longer ships. Only `@ghostdiff/core` publishes types.
- The action's `dist/` must be committed when the action is released (GitHub runs it directly); handled in step 4.
- Watcher (step 1):
  - One preload file (`dist/preload.js`, no code splitting) loaded with `NODE_OPTIONS=--import`. It does nothing unless `GHOSTDIFF_OUT` is set.
  - Child processes get it through `NODE_OPTIONS`; when code passes its own `env`, the watcher adds its variables back.
  - Worker threads ignore `NODE_OPTIONS`, so `Worker` is wrapped: `--import` is added to `execArgv`, and code-string workers get a first line that loads the watcher.
  - `process.env` is a Proxy. Reads made by Node itself (top stack frame is `node:`) are ignored; copying the whole environment is one `env *` event.
  - Each event names the first package on the stack and the first project file. Test tools that only pass calls along (spies, runners, TS loaders, coverage) are skipped when anything else is on the stack.
  - Every new event is appended to `<GHOSTDIFF_OUT>/<pid>-<thread>.ndjson` at once, so a killed worker keeps what it saw.
  - Paths become `<root>/…`, `<tmp>/…`, `~/…`, with timestamps and IDs replaced by `*`; local servers become `localhost:*`.
  - `ghostdiff watch -- <command>` runs a command under the watcher and lists what project code did.
  - Temp paths keep only the readable start of the first name (`<tmp>/pino-*`): random IDs come in every shape.
- Compare (step 2):
  - The base ref is checked out with `git worktree` into a temp folder and installed with the lockfile's package manager (`npm ci`, `pnpm install --frozen-lockfile`, …). "Your changes" is the current checkout, uncommitted changes included, run in place.
  - The two runs are sequential, so tests that use fixed ports don't collide.
  - A capability is new only if nothing did it on the base (same kind + target). Moving a call to another file is not a change.
  - Tool caches (`node_modules/.vite`, `coverage/`, `.turbo`, …) are ignored: only the fresh base checkout writes them.
  - Checked on ofetch: no changes → "No new behavior"; three lines of hidden telemetry → exactly the new host and `NPM_TOKEN`.
- Extra checks (step 3):
  - New dependencies: lockfile diff (pnpm v6/v9, npm, yarn classic/berry) + npm registry for publish age and install scripts.
  - "Added but not tested": static scan of `git diff` plus untracked files for `fetch()`, `process.env`, `exec`/`spawn`, file I/O calls, cross-referenced with the head watcher events by file and kind.
  - Test files (`*.test.*`, `*.spec.*`, `__tests__/`, `tests/`) are skipped.
  - Checked on ofetch: `is-odd` flagged as new (8 years old), untested `fetch()` and `process.env` in a new telemetry file both caught.
- Reports + Action (step 4):
  - Three output formats: Markdown (PR comments), JSON (stable schema with version), SARIF (GitHub code scanning / Snyk).
  - CLI: `ghostdiff diff main --markdown`, `--json`, `--sarif`.
  - GitHub Action posts a self-updating comment (finds `<!-- ghostdiff -->` marker). Outputs `has-changes` and `json`. Also writes the job step summary.
  - Action's `dist/` is committed (GitHub runs it directly); unignored via `.gitignore`.
- MCP server (step 5):
  - `ghostdiff_run`: runs `compare()` and returns markdown or JSON. Params: `base_ref`, `command`, `cwd`, `install`, `format`.
  - `ghostdiff_explain`: takes a report string, pattern-matches findings, returns structured guidance on what to review and what to do.
  - Server uses `@modelcontextprotocol/sdk` with stdio transport. Split into `server.ts` (testable) and `index.ts` (stdio entry).
  - Add to Claude Code: `"ghostdiff": { "command": "npx", "args": ["ghostdiff-mcp"] }` in MCP config.
- Real-world test (step 6):
  - 20 synthetic scenarios: 5 attack sims (event-stream, ua-parser-js, node-ipc, colors/faker, cryptominer) + 10 clean PRs + 5 feature PRs.
  - 0 false positives, 0 false negatives. All 5 attacks detected, all 10 clean PRs clean.
  - Also verified on real ofetch repo with injected attack: correctly caught new dep + untested fetch/env.
- Weakened tests + calls that don't exist (after launch):
  - `readChanges()` parses `git diff --unified=0` once (added and removed lines, new and deleted files, untracked files) and both checks use it.
  - Weakened tests: deleted test/snapshot files, fewer checks than before, same `expect(x).matcher` with a different value (only when source code also changed; style rewrites like `.to.equal` → `.toBe` are ignored), `.skip`/`.only`/`xit`, conditional skips (medium), `process.env.VITEST`/`NODE_ENV === "test"` in source, test config that excludes or hides tests. Text inside quotes is ignored.
  - Calls that don't exist: imports and `require`s of packages and Node built-ins on added lines. A separate Node process loads each module from the importing file's location and checks named imports and `pkg.method(` calls with `in`. TypeScript named imports are checked only when used as values (could be types). Path aliases from tsconfig `paths`, `@/`, `~/`, `#`, virtual modules and the project's own package names are skipped. A module that can't be loaded is never reported; only a package with no folder in any `node_modules` above the file is "not installed".
  - Checked on 100 commits of express, pino, ofetch: 0 false "doesn't exist"; test findings only where a test was really deleted or conditionally skipped.
- Layout:

```
ghostdiff/
├── packages/core    → @ghostdiff/core
├── packages/cli     → ghostdiff
├── packages/mcp     → @ghostdiff/mcp
├── packages/action  → ghostdiff/action
├── examples/        → sample projects to test against
└── docs/
```

Research and background: [../research](../research)
