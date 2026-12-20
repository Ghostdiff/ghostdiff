import { defineConfig } from "tsup";

// GitHub runs the action straight from dist/, so every dependency must be bundled in.
export default defineConfig({
  entry: ["src/index.ts"],
  format: ["esm"],
  target: "node22",
  clean: true,
  noExternal: [/.*/],
});
