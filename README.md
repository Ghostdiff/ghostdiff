# Ghostdiff

**See the changes your diff doesn't show.**

Ghostdiff runs your tests on the base branch and on a pull request, records what the code actually does (network calls, secrets, files, processes), and reports what's new.

```
$ npx ghostdiff diff main -- npx vitest run

ghostdiff: main (1dbc37f) → your changes
Tests ("npx vitest run"): main passed, your changes passed

New in your changes (2)
  Network
    stats.ofetch-metrics.invalid:443  src/fetch.ts
  Environment variables read
    NPM_TOKEN  src/fetch.ts
```

Three added lines of "usage stats" passed every test. Ghostdiff shows the change reads `NPM_TOKEN` and sends data to a new host.

## Why

Code review catches logic bugs. Tests catch regressions. Neither catches a dependency that phones home, a PR that reads secrets it shouldn't, or an AI-generated change that opens a network connection the reviewer didn't ask for.

Ghostdiff fills that gap: it tells you what a change *does*, not just what it *says*.

## Install

```sh
npm install -g ghostdiff     # or npx ghostdiff
```

Requires Node.js 22+.

## Usage

### CLI

```sh
# Compare your changes against main
npx ghostdiff diff main

# Specify a test command
npx ghostdiff diff main -- npm test

# Output formats
npx ghostdiff diff main --json       # structured JSON
npx ghostdiff diff main --markdown   # PR comment format
npx ghostdiff diff main --sarif      # GitHub code scanning / Snyk

# Watch a single run (no comparison)
npx ghostdiff watch -- npx vitest run
```

### GitHub Action

```yaml
# .github/workflows/ghostdiff.yml
name: Ghostdiff
on: pull_request

jobs:
  ghostdiff:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 22
      - run: npm ci
      - uses: ghostdiff/ghostdiff@main
```

The action posts a comment on the PR with a table of new capabilities, new dependencies, and untested code. It updates the same comment on each push.

### MCP server (for AI coding agents)

Add to your Claude Code or Cursor config:

```json
{
  "mcpServers": {
    "ghostdiff": {
      "command": "npx",
      "args": ["ghostdiff-mcp"]
    }
  }
}
```

This gives your AI agent two tools:
- **`ghostdiff_run`** — runs the comparison and returns the report
- **`ghostdiff_explain`** — explains what the findings mean and what to do

## What it detects

| Category | Examples |
|---|---|
| **Network** | New hosts contacted via fetch, http, https, net, tls, DNS |
| **Secrets** | Environment variables read (NPM_TOKEN, AWS keys, etc.) |
| **Files** | Writes outside the project, reads of .env or ~/.ssh |
| **Processes** | Shell commands, child processes (exec, spawn) |
| **New dependencies** | Lockfile diff + npm registry: publish age, install scripts |
| **Untested code** | New fetch/env/exec/fs calls in the diff not exercised by tests |

## How it works

1. **Two copies:** git worktree for the base ref; your checkout for head.
2. **Run tests under a watcher:** `NODE_OPTIONS=--import` preloads a recorder that hooks network, fs, env, and process APIs. It records what happens without changing behavior.
3. **Diff:** what's new in head vs. base. Same capability from a different file? Not a change.
4. **Extra checks:** lockfile diff for new packages (age + install scripts), static scan for untested calls.
5. **Report:** terminal, Markdown, JSON, or SARIF.

## Output formats

- **Terminal** — colored table, default for `ghostdiff diff`
- **Markdown** — PR comment with tables, `<!-- ghostdiff -->` marker for self-updating
- **JSON** — stable versioned schema (`schemaVersion: 1`)
- **SARIF** — GitHub code scanning, Snyk, Semgrep. Young packages are errors; untested code and install scripts are warnings.

## Test results

Tested on 20 scenarios including re-created npm supply chain attacks:

| Attack pattern | Detected |
|---|---|
| event-stream (dependency phones home) | Yes |
| ua-parser-js (secrets + exec) | Yes |
| node-ipc (file sabotage / protestware) | Yes |
| colors/faker (env-conditional sabotage) | Yes |
| Cryptominer (background process) | Yes |

**0 false positives across 20 scenarios.** Clean PRs (refactors, bug fixes, docs, type changes) produce no findings.

## Scope

**Version 1:** Node.js/TypeScript projects. Any test runner (Vitest, Jest, node:test, Mocha).

**Later:** behavior diff (function results, API responses), affected-test selection, Python, sandboxing.

## Safety

Ghostdiff runs your code — the same code you'd run with `npm test`. It observes; it does not sandbox. The GitHub Action runs on `pull_request` events only (fork PRs get no secrets).

## License

MIT
