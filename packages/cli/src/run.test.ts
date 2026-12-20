import type { CapabilityEvent } from "@ghostdiff/core";
import { describe, expect, it } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { run, summarize } from "./run.js";

describe("run", () => {
  it("prints the version", async () => {
    expect(await run(["--version"])).toEqual({
      exitCode: 0,
      stdout: `${pkg.version}\n`,
      stderr: "",
    });
  });

  it("prints help when no command is given", async () => {
    const result = await run([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("ghostdiff diff <base-ref>");
    expect(result.stdout).toContain("ghostdiff watch");
  });

  it("fails on an unknown command", async () => {
    const result = await run(["nope"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Unknown command: nope");
  });

  it("watch needs a command", async () => {
    const result = await run(["watch"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("ghostdiff watch -- <command>");
  });

  it("watch runs the command and reports what it did, with its exit code", async () => {
    const script = "void process.env.CLI_TEST_SECRET; process.exitCode = 3;";
    const result = await run(["watch", "--json", "--", `node -e "${script}"`]);
    expect(result.exitCode).toBe(3);
    const events = JSON.parse(result.stdout) as CapabilityEvent[];
    expect(events.map((e) => `${e.kind} ${e.target}`)).toContain("env CLI_TEST_SECRET");
  }, 30_000);
});

describe("summarize", () => {
  const events: CapabilityEvent[] = [
    { kind: "network", target: "api.example.com:443", source: { file: "<root>/src/api.ts" } },
    {
      kind: "network",
      target: "telemetry.example.com:443",
      source: { package: "some-sdk", file: "<root>/src/index.ts" },
    },
    { kind: "env", target: "CI", source: { package: "std-env" } },
    { kind: "module", target: "node:fs", source: { file: "<root>/src/api.ts" } },
  ];

  it("lists what project code did, and says how much was left out", () => {
    expect(summarize(events, false)).toBe(
      [
        "Network (2)",
        "  api.example.com:443        src/api.ts",
        "  telemetry.example.com:443  some-sdk (via src/index.ts)",
        "",
        "2 more from test tools, dependencies and Node built-ins (--all to list them).",
        "",
      ].join("\n"),
    );
  });

  it("--all lists everything", () => {
    const text = summarize(events, true);
    expect(text).toContain("Environment variables read (1)\n  CI  std-env");
    expect(text).toContain("Packages loaded (1)\n  node:fs  src/api.ts");
  });
});
