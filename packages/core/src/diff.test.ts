import { describe, expect, test } from "vitest";
import { diffEvents } from "./diff.js";
import type { CapabilityEvent } from "./events.js";

const ev = (kind: CapabilityEvent["kind"], target: string, file: string): CapabilityEvent => ({
  kind,
  target,
  source: { file },
});

describe("diffEvents", () => {
  test("the same events give an empty diff", () => {
    const events = [ev("network", "api.example.com:443", "<root>/a.ts")];
    expect(diffEvents(events, events)).toEqual({ added: [], removed: [] });
  });

  test("reports what is new and what is gone, with every source", () => {
    const base = [
      ev("env", "OLD_TOKEN", "<root>/a.ts"),
      ev("network", "api.example.com:443", "<root>/a.ts"),
    ];
    const head = [
      ev("network", "api.example.com:443", "<root>/a.ts"),
      ev("network", "evil.example:443", "<root>/b.ts"),
      ev("network", "evil.example:443", "<root>/c.ts"),
    ];
    expect(diffEvents(base, head)).toEqual({
      added: [
        {
          kind: "network",
          target: "evil.example:443",
          sources: [{ file: "<root>/b.ts" }, { file: "<root>/c.ts" }],
        },
      ],
      removed: [{ kind: "env", target: "OLD_TOKEN", sources: [{ file: "<root>/a.ts" }] }],
    });
  });

  test("moving a call to another file is not a change", () => {
    const base = [ev("network", "api.example.com:443", "<root>/old.ts")];
    const head = [ev("network", "api.example.com:443", "<root>/new.ts")];
    expect(diffEvents(base, head)).toEqual({ added: [], removed: [] });
  });

  test("ignores tool caches, which only a fresh checkout writes", () => {
    const base = [
      ev("fs.write", "<root>/node_modules/.vite/vitest/*", "<root>/x"),
      ev("fs.write", "<root>/packages/a/coverage/index.html", "<root>/x"),
    ];
    expect(diffEvents(base, [])).toEqual({ added: [], removed: [] });
  });

  test("lists the most important kinds first", () => {
    const head = [
      ev("module", "left-pad", "<root>/a.ts"),
      ev("network", "x.example:443", "<root>/a.ts"),
    ];
    expect(diffEvents([], head).added.map((c) => c.kind)).toEqual(["network", "module"]);
  });
});
