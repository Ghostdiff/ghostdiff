export { findMadeUpApis, type ImportBinding, packageName, parseImports } from "./apis.js";
export {
  type CodeFinding,
  type FileChange,
  type Hunk,
  parseChanges,
  readChanges,
} from "./changes.js";
export {
  type CompareOptions,
  type CompareResult,
  compare,
  detectPackageManager,
  installCommand,
  type RunSide,
} from "./compare.js";
export {
  checkNewDeps,
  type DepFinding,
  parseNpmLock,
  parsePnpmLock,
  parseYarnLock,
} from "./deps.js";
export { type Capability, type CapabilityDiff, diffEvents, isToolOutput } from "./diff.js";
export * from "./events.js";
export {
  collapseRandom,
  normalizeHost,
  normalizePath,
  type PathContext,
  packageOf,
} from "./normalize.js";
export { COMMENT_MARKER, jsonReport, markdownReport, sarifReport } from "./report.js";
export { isSensitive } from "./sensitive.js";
export { findUntested, parseDiff, type UntestedCall } from "./untested.js";
export {
  preloadUrl,
  readEvents,
  type WatchOptions,
  type WatchResult,
  watch,
  watcherEnv,
} from "./watch.js";
export { findWeakenedTests } from "./weakened.js";
