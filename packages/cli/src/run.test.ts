import { describe, expect, it } from "vitest";
import pkg from "../package.json" with { type: "json" };
import { run } from "./run.js";

describe("run", () => {
  it("prints the version", () => {
    expect(run(["--version"])).toEqual({ exitCode: 0, stdout: `${pkg.version}\n`, stderr: "" });
  });

  it("prints help when no command is given", () => {
    const result = run([]);
    expect(result.exitCode).toBe(0);
    expect(result.stdout).toContain("ghostdiff diff <base-ref>");
  });

  it("fails on an unknown command", () => {
    const result = run(["nope"]);
    expect(result.exitCode).toBe(1);
    expect(result.stderr).toContain("Unknown command: nope");
  });
});
