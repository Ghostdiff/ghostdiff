# Ghostdiff

**See the changes your diff doesn't show.**

A normal diff shows which lines of code changed. Ghostdiff shows what the change actually _does_ when it runs:

- **Behavior changes:** which function results, API responses, and database writes changed
- **New powers:** new network hosts, secrets and environment variables read, files written, shell commands run, new packages (and how new they are)

It runs your existing tests on the base branch and on the pull request, compares the two, and posts a short report on the PR. It works the same for changes from Claude, Cursor, Codex, or humans.

```
npx ghostdiff diff main
```

> Status: early development. Not usable yet.

Research and background: [../research](../research)
