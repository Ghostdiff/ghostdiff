<p align="center">
  <img src="docs/banner.svg" alt="Ghostdiff" width="700"/>
</p>

<p align="center">
  <strong>See the changes your diff doesn't show.</strong>
</p>

<p align="center">
  <a href="#install">Install</a> &middot;
  <a href="#github-action">GitHub Action</a> &middot;
  <a href="#mcp-server">MCP Server</a> &middot;
  <a href="#what-it-detects">Detection</a> &middot;
  <a href="#how-it-works">How it works</a>
</p>

---

A normal diff shows which lines changed. Ghostdiff shows what those lines **do** when they run.

It runs your tests on the base branch and on the pull request, records every network call, secret read, file write, and process spawn, and tells you what's new.

```
$ npx ghostdiff diff main

ghostdiff: main (1dbc37f) → your changes
Tests ("npm test"): main passed, your changes passed

New in your changes (2)
  Network
    stats.ofetch-metrics.invalid:443  src/fetch.ts
  Environment variables read
    NPM_TOKEN  src/fetch.ts
```

Three lines of "usage analytics" passed every test. Ghostdiff caught it reading `NPM_TOKEN` and sending data to a new host.

## The problem

Your test suite says "all green." Your reviewer reads the diff and approves.

But the diff doesn't tell you:

- A new dependency **phones home** on install
- An AI-generated PR quietly **reads AWS keys** it doesn't need
- A contributor's "small fix" **opens a network connection** to an unknown host
- A new package was published **2 hours ago** and has install scripts

These are the attacks behind event-stream, ua-parser-js, node-ipc, and colors. They all passed tests. They all looked fine in the diff.

**Ghostdiff catches them.**

## Install

```sh
npm install -g ghostdiff
```

Or run directly:

```sh
npx ghostdiff diff main
```

> Requires Node.js 22+. Works with any test runner — Vitest, Jest, node:test, Mocha.

## Quick start

```sh
# Compare your changes against main
npx ghostdiff diff main

# Custom test command
npx ghostdiff diff main -- npm test

# Watch a single run (no comparison)
npx ghostdiff watch -- npx vitest run
```

### Output formats

```sh
npx ghostdiff diff main              # terminal (default)
npx ghostdiff diff main --markdown   # PR comment
npx ghostdiff diff main --json       # structured JSON (schemaVersion: 1)
npx ghostdiff diff main --sarif      # GitHub code scanning / Snyk / Semgrep
```

## GitHub Action

Add one file. Every PR gets a comment showing what changed.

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

The action posts a table of new capabilities, new dependencies, and untested code. It updates the same comment on each push — no spam.

## MCP server

Let your AI coding agent check its own changes before opening a PR.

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

Two tools:
- **`ghostdiff_run`** — run the comparison, get the report
- **`ghostdiff_explain`** — explain what the findings mean and what to do

Works with Claude Code, Cursor, and any MCP-compatible agent.

## What it detects

| | Category | What Ghostdiff sees |
|---|---|---|
| :globe_with_meridians: | **Network** | New hosts contacted via fetch, http, https, net, tls, DNS |
| :key: | **Secrets** | Environment variables read — NPM_TOKEN, AWS keys, GITHUB_TOKEN |
| :file_folder: | **Files** | Writes outside the project, reads of `.env`, `~/.ssh`, sensitive paths |
| :computer: | **Processes** | Shell commands, child processes (exec, spawn) |
| :package: | **Dependencies** | New packages in the lockfile — publish age, install scripts |
| :warning: | **Untested code** | New network/env/exec/fs calls in the diff not exercised by tests |

## How it works

```
  base branch                    your changes
  ┌──────────┐                   ┌──────────┐
  │ git      │                   │ current  │
  │ worktree │                   │ checkout │
  └────┬─────┘                   └────┬─────┘
       │                              │
       ▼                              ▼
  ┌──────────┐                   ┌──────────┐
  │ run tests│                   │ run tests│
  │ + watcher│                   │ + watcher│
  └────┬─────┘                   └────┬─────┘
       │                              │
       │    ┌──────────────────┐      │
       └───►│  diff + report   │◄─────┘
            └──────────────────┘
```

1. **Two copies** — git worktree for the base ref, your checkout for head
2. **Watcher** — `NODE_OPTIONS=--import` preloads a recorder that hooks network, fs, env, and process APIs. No behavior changes, just observation.
3. **Diff** — what's new in head vs. base. Same call from a different file? Not a change.
4. **Dep check** — lockfile diff + npm registry lookup for publish age and install scripts
5. **Untested scan** — static analysis of the git diff for new calls not covered by the watcher
6. **Report** — terminal, Markdown, JSON, or SARIF

## Attack detection

Tested against re-created npm supply chain attacks:

| Attack pattern | Caught | How |
|---|:---:|---|
| **event-stream** — dependency phones home | :white_check_mark: | New network host + env var read |
| **ua-parser-js** — steals secrets + runs exec | :white_check_mark: | 5 new capabilities flagged |
| **node-ipc** — reads ~/.ssh, writes to disk | :white_check_mark: | File read + file write + untested |
| **colors/faker** — env-conditional sabotage | :white_check_mark: | 3 new capabilities + untested |
| **Cryptominer** — spawns background process | :white_check_mark: | Process spawn + network call |

**0 false positives** across 20 test scenarios. Clean PRs (refactors, bug fixes, docs, type changes) produce zero findings.

## Scope

**Now:** Node.js and TypeScript projects. Any test runner.

**Coming:** Behavior diff (function results, API responses), affected-test selection, Python support, sandboxing.

## Safety

Ghostdiff runs your code — the same code you'd run with `npm test`. It watches; it does not sandbox. The GitHub Action runs on `pull_request` events only (fork PRs get no secrets). Never run it on code you wouldn't run yourself.

## License

MIT
