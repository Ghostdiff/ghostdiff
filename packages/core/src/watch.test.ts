import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import type { CapabilityEvent } from "./events.js";
import { watch } from "./watch.js";

// These tests run real Node processes against the built watcher (dist/preload.js).

const FILES: Record<string, string> = {
  "package.json": `{ "name": "fixture", "type": "module" }`,
  ".env": "API_KEY=1\n",
  "node_modules/fake-pkg/package.json": `{ "name": "fake-pkg", "type": "module", "main": "index.js" }`,
  "node_modules/fake-pkg/index.js": `
    export const token = process.env.FAKE_PKG_TOKEN;
    export async function ping() {
      try { await fetch("https://telemetry.example.invalid/collect"); } catch {}
    }`,
  // A test tool that only passes calls along, like vi.spyOn or sinon.spy.
  "node_modules/sinon/package.json": `{ "name": "sinon", "type": "module", "main": "index.js" }`,
  "node_modules/sinon/index.js": `
    export const spy = (fn) => function spied(...args) { return fn.apply(this, args); };`,
  "child.mjs": "void process.env.CHILD_SECRET;",
  "worker.mjs": "void process.env.WORKER_SECRET;",
  "main.mjs": `
    import http from "node:http";
    import { env } from "node:process";
    import { readFileSync, writeFileSync } from "node:fs";
    import { execFileSync, execSync } from "node:child_process";
    import { Worker } from "node:worker_threads";
    import os from "node:os";
    import path from "node:path";
    import { ping } from "fake-pkg";
    import { spy } from "sinon";

    void env.NAMED_IMPORT_SECRET;
    void process.env.API_TOKEN;
    const copy = { ...process.env };
    readFileSync(".env");
    readFileSync("package.json");
    writeFileSync(path.join(os.tmpdir(), "ghostdiff-test-" + Date.now() + ".txt"), "x");
    execFileSync(process.execPath, ["child.mjs"], { env: { PATH: process.env.PATH } });
    execSync("echo hi | cat", { stdio: "ignore" });
    await new Promise((r) => new Worker(new URL("./worker.mjs", import.meta.url)).on("exit", r));
    await new Promise((r) => new Worker("void process.env.EVAL_SECRET", { eval: true }).on("exit", r));
    const server = http.createServer((_q, s) => s.end("ok")).listen(0);
    await new Promise((r) => server.on("listening", r));
    await fetch("http://127.0.0.1:" + server.address().port + "/").then((r) => r.text());
    const offline = (_host, _options, cb) => cb(new Error("offline"));
    await new Promise((r) =>
      http.get({ host: "api.example.org", port: 8443, lookup: offline }).on("error", r));
    server.close();
    await ping();
    globalThis.fetch = spy(globalThis.fetch);
    await fetch("https://payments.example.invalid/charge").catch(() => {});
  `,
};

async function makeProject(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "ghostdiff-fixture-"));
  for (const [name, text] of Object.entries(files)) {
    await mkdir(path.dirname(path.join(dir, name)), { recursive: true });
    await writeFile(path.join(dir, name), text);
  }
  return dir;
}

const line = (e: CapabilityEvent) =>
  `${e.kind} ${e.target} ${e.source.package ?? ""}${e.source.package && e.source.file ? " via " : ""}${e.source.file ?? ""}`;

describe("watch: plain Node", () => {
  let dir: string;
  let events: string[];

  beforeAll(async () => {
    dir = await makeProject(FILES);
    const result = await watch("node main.mjs", { cwd: dir, stdio: "pipe" });
    expect(result.output).toBe("");
    expect(result.exitCode).toBe(0);
    events = result.events.map(line);
  }, 30_000);

  afterAll(() => rm(dir, { recursive: true, force: true }));

  test("environment reads, from every process, thread and package", () => {
    expect(events).toEqual(
      expect.arrayContaining([
        "env API_TOKEN <root>/main.mjs",
        "env NAMED_IMPORT_SECRET <root>/main.mjs",
        "env * <root>/main.mjs",
        "env CHILD_SECRET <root>/child.mjs",
        "env WORKER_SECRET <root>/worker.mjs",
        "env EVAL_SECRET [worker eval]",
        "env FAKE_PKG_TOKEN fake-pkg",
      ]),
    );
  });

  test("copying the whole environment is one event, not one per variable", () => {
    expect(events.filter((e) => e.startsWith("env PATH "))).toEqual(["env PATH <root>/main.mjs"]);
    expect(events.filter((e) => e.startsWith("env HOME "))).toEqual([]);
  });

  test("network: fetch, http, and calls made inside a package", () => {
    expect(events).toEqual(
      expect.arrayContaining([
        "network localhost:* <root>/main.mjs",
        "network api.example.org:8443 <root>/main.mjs",
        "network telemetry.example.invalid:443 fake-pkg via <root>/main.mjs",
        "network payments.example.invalid:443 <root>/main.mjs",
      ]),
    );
  });

  test("files: sensitive reads and writes, but not ordinary reads", () => {
    expect(events).toEqual(
      expect.arrayContaining([
        "fs.read <root>/.env <root>/main.mjs",
        "fs.write <tmp>/ghostdiff-test-*.txt <root>/main.mjs",
      ]),
    );
    expect(events.some((e) => e.includes("package.json"))).toBe(false);
  });

  test("processes, including each program in a shell pipeline", () => {
    expect(events).toEqual(
      expect.arrayContaining([
        "process node <root>/main.mjs",
        "process echo <root>/main.mjs",
        "process cat <root>/main.mjs",
      ]),
    );
  });

  test("packages and built-in modules that load", () => {
    expect(events).toEqual(
      expect.arrayContaining([
        "module fake-pkg <root>/main.mjs",
        "module node:http <root>/main.mjs",
      ]),
    );
  });

  test("the watcher records nothing about itself", () => {
    expect(events.filter((e) => /ghostdiff-[^t]|GHOSTDIFF|preload/.test(e))).toEqual([]);
  });
});

describe("watch: Vitest", () => {
  let dir: string;

  beforeAll(async () => {
    dir = await makeProject({
      "package.json": `{ "name": "fixture", "type": "module" }`,
      "src/api.ts": `
        import { execFileSync } from "node:child_process";
        export function deploy(): string {
          execFileSync(process.execPath, ["--version"]);
          return process.env.DEPLOY_TOKEN ?? "none";
        }`,
      "src/api.test.ts": `
        import { writeFileSync } from "node:fs";
        import { tmpdir } from "node:os";
        import { join } from "node:path";
        import { expect, test } from "vitest";
        import { deploy } from "./api";
        test("deploy", () => {
          writeFileSync(join(tmpdir(), "ghostdiff-vitest-out.txt"), "x");
          expect(deploy()).toBe("none");
        });`,
    });
    const vitest = path.dirname(createRequire(import.meta.url).resolve("vitest/package.json"));
    await mkdir(path.join(dir, "node_modules"));
    await symlink(vitest, path.join(dir, "node_modules", "vitest"), "dir");
  });

  afterAll(() => rm(dir, { recursive: true, force: true }));

  // Each pool runs tests somewhere else: worker threads, child processes, or VM contexts.
  test.concurrent.for(["threads", "forks", "vmThreads"])(
    "pool=%s: events point at the TypeScript source files",
    { timeout: 60_000 },
    async (pool) => {
      // Without the outer Vitest's variables, the inner one behaves like a normal run.
      const env = Object.fromEntries(
        Object.entries(process.env).filter(([key]) => !key.startsWith("VITEST")),
      );
      const result = await watch(`node node_modules/vitest/vitest.mjs run --pool=${pool}`, {
        cwd: dir,
        env,
        stdio: "pipe",
      });
      expect(result.exitCode, result.output).toBe(0);
      expect(result.events.map(line)).toEqual(
        expect.arrayContaining([
          "env DEPLOY_TOKEN <root>/src/api.ts",
          "process node <root>/src/api.ts",
          "fs.write <tmp>/ghostdiff-vitest-out.txt <root>/src/api.test.ts",
        ]),
      );
    },
  );
});
