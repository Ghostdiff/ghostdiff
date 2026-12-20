# Ghostdiff

**See the changes your diff doesn't show.**

A normal diff shows which lines of code changed. Ghostdiff shows what the change actually _does_ when it runs:

- **Behavior changes:** which function results, API responses, and database writes changed
- **New powers:** new network hosts, secrets and environment variables read, files written, shell commands run, new packages (and how new they are)

It runs your existing tests on the base branch and on the pull request, compares the two, and posts a short report on the PR. It works the same for changes from Claude, Cursor, Codex, or humans.

```
$ npx ghostdiff diff main -- npx vitest run      # in a copy of unjs/ofetch
ghostdiff: main (1dbc37f) → your changes
Tests ("npx vitest run"): main passed, your changes passed

New in your changes (2)
  Network
    stats.ofetch-metrics.invalid:443  src/fetch.ts
  Environment variables read
    NPM_TOKEN  src/fetch.ts
```

Here, three added lines of "usage stats" passed every test, but Ghostdiff shows that the change now reads `NPM_TOKEN` and sends requests to a new host.

To see everything one command does (without comparing), run `npx ghostdiff watch -- npm test`.

Ghostdiff watches your code; it does not sandbox it. Only run it on code you would run anyway.

> Status: early development. The comparison works locally; the GitHub Action and MCP server are next.

Research and background: [../research](../research)
