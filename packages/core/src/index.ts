export {
  type CompareOptions,
  type CompareResult,
  compare,
  detectPackageManager,
  installCommand,
  type RunSide,
} from "./compare.js";
export { type Capability, type CapabilityDiff, diffEvents, isToolOutput } from "./diff.js";
export * from "./events.js";
export {
  collapseRandom,
  normalizeHost,
  normalizePath,
  type PathContext,
  packageOf,
} from "./normalize.js";
export { isSensitive } from "./sensitive.js";
export {
  preloadUrl,
  readEvents,
  type WatchOptions,
  type WatchResult,
  watch,
  watcherEnv,
} from "./watch.js";
