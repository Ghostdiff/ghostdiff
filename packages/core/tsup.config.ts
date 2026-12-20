import { defineConfig } from "tsup";

export default defineConfig({
  entry: ["src/index.ts", "src/preload.ts"],
  format: ["esm"],
  target: "node22",
  clean: true,
  sourcemap: true,
  // preload.js must be one file: the watcher recognizes its own stack frames by file name.
  splitting: false,
});
