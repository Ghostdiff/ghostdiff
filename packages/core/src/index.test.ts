import { describe, expect, it } from "vitest";
import { capabilityKey } from "./index.js";

describe("capabilityKey", () => {
  it("prefers the package over the file as the origin", () => {
    expect(
      capabilityKey({
        kind: "network",
        target: "api.example.com:443",
        source: { file: "node_modules/foo/index.js", package: "foo" },
      }),
    ).toBe("network|api.example.com:443|foo");
  });

  it("treats the same capability from different origins as different", () => {
    const a = capabilityKey({ kind: "env", target: "STRIPE_KEY", source: { file: "src/a.ts" } });
    const b = capabilityKey({ kind: "env", target: "STRIPE_KEY", source: { file: "src/b.ts" } });
    expect(a).not.toBe(b);
  });
});
