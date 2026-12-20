// Loaded into every Node process and worker of a watched run (`node --import`).
// Does nothing unless GHOSTDIFF_OUT says where to write, so it is safe to leave in
// NODE_OPTIONS.
import { syncBuiltinESMExports } from "node:module";
import {
  hookEnv,
  hookFs,
  hookModules,
  hookNetwork,
  hookProcesses,
  hookWorkers,
} from "./watcher/hooks.js";
import { createRecorder, OUT_ENV, ROOT_ENV } from "./watcher/recorder.js";

const INSTALLED = Symbol.for("ghostdiff.watcher");
const state = globalThis as { [INSTALLED]?: true };
const outDir = process.env[OUT_ENV];

if (outDir && !state[INSTALLED]) {
  state[INSTALLED] = true;
  const recorder = createRecorder(outDir, process.env[ROOT_ENV] ?? process.cwd());
  hookModules(recorder);
  hookFs(recorder);
  hookNetwork(recorder);
  hookProcesses(recorder);
  hookWorkers(recorder);
  // Last, so the watcher's own start-up reads are not recorded.
  hookEnv(recorder);
  // `import { spawn } from "node:child_process"` must see the hooked functions too.
  syncBuiltinESMExports();
}
