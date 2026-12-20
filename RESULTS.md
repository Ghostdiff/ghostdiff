# Real-world test results

20 synthetic scenarios + 1 real OSS project (ofetch). Run on 2026-12-20.

## Synthetic scenarios (20)

5 attack simulations + 10 clean PRs + 5 feature PRs with legitimate new capabilities.

| # | Scenario | Expected | Added | Removed | Deps | Untested | Result |
|---|----------|----------|-------|---------|------|----------|--------|
| 1 | New dep with hidden network call (event-stream style) | findings | 2 | 0 | 0 | 0 | OK |
| 2 | New code reads secrets and spawns process | findings | 5 | 0 | 0 | 0 | OK |
| 3 | New code writes to files outside project (protestware) | findings | 3 | 0 | 0 | 1 | OK |
| 4 | Code reads CI/prod env vars to decide behavior | findings | 3 | 0 | 0 | 1 | OK |
| 5 | Spawns background process (cryptominer pattern) | findings | 2 | 0 | 0 | 0 | OK |
| 6 | Pure refactor: rename variable, no new capabilities | clean | 0 | 0 | 0 | 0 | OK |
| 7 | Add new pure function with test | clean | 0 | 0 | 0 | 0 | OK |
| 8 | Fix off-by-one bug | clean | 0 | 0 | 0 | 0 | OK |
| 9 | Add JSDoc comments only | clean | 0 | 0 | 0 | 0 | OK |
| 10 | Add config file, no runtime change | clean | 0 | 0 | 0 | 0 | OK |
| 11 | New feature: reads env vars (feature flag) | findings | 2 | 0 | 0 | 0 | OK |
| 12 | New fetch call that's exercised by tests | findings | 1 | 0 | 0 | 0 | OK |
| 13 | New feature: reads a config file | findings | 1 | 0 | 0 | 1 | OK |
| 14 | New feature: runs git command | findings | 2 | 0 | 0 | 0 | OK |
| 15 | Remove a network call (should show removed, not added) | clean | 0 | 1 | 0 | 0 | OK |
| 16 | New fetch call added but not tested | findings | 0 | 0 | 0 | 1 | OK |
| 17 | Mix of clean refactor + new network call | findings | 1 | 0 | 0 | 0 | OK |
| 18 | Rename exports, add type-like patterns | clean | 0 | 0 | 0 | 0 | OK |
| 19 | Wrap existing code in try/catch | clean | 0 | 0 | 0 | 0 | OK |
| 20 | Add in-memory cache, no new I/O | clean | 0 | 0 | 0 | 0 | OK |

**False positives: 0 · False negatives: 0 · FP rate: 0.00/PR (target: < 1.0)**

## Real OSS project: ofetch

Simulated attack on [ofetch](https://github.com/unjs/ofetch) (HTTP client, 94 tests):

- Added `src/telemetry.ts` with hidden `fetch()` to external host + `process.env.NPM_TOKEN` read
- Added `is-odd` as new dependency

**Findings:** 1 new dep (is-odd, 8 years old), 2 untested calls (process.env, fetch). All correct.

## Attack detection summary

| Attack pattern | Detected? | How |
|---|---|---|
| event-stream (malicious dep phoning home) | Yes | New network host + env read |
| ua-parser-js (secrets + exec) | Yes | 5 new capabilities (env reads, exec, network) |
| node-ipc (file sabotage) | Yes | File read/write + untested |
| colors/faker (env-conditional) | Yes | 3 new capabilities + untested |
| Cryptominer (background process) | Yes | New process spawn + network |
