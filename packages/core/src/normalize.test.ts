import { describe, expect, test } from "vitest";
import { collapseRandom, normalizeHost, normalizePath, packageOf } from "./normalize.js";
import { isSensitive } from "./sensitive.js";

const ctx = { root: "/work/app", home: "/home/dev", tmp: ["/tmp", "/private/tmp"] };

describe("normalizePath", () => {
  test("names project, temp and home files the same way on every machine", () => {
    expect(normalizePath("/work/app/src/a.ts", ctx)).toBe("<root>/src/a.ts");
    expect(normalizePath("src/a.ts", ctx)).toBe("<root>/src/a.ts");
    expect(normalizePath("/home/dev/.ssh/id_rsa", ctx)).toBe("~/.ssh/id_rsa");
    expect(normalizePath("/etc/hosts", ctx)).toBe("/etc/hosts");
  });

  test("keeps only the readable start of temp names", () => {
    expect(normalizePath("/tmp/jest_rs/cache-1734567890123.json", ctx)).toBe("<tmp>/jest_rs/*");
    expect(normalizePath("/private/tmp/vitest-a8Xk2p/out.txt", ctx)).toBe("<tmp>/vitest-*");
    expect(normalizePath("/tmp/pino-8854-3/log", ctx)).toBe("<tmp>/pino-*");
    expect(normalizePath("/tmp/ghostdiff-test-1734.txt", ctx)).toBe("<tmp>/ghostdiff-test-*");
    expect(normalizePath("/tmp/out.txt", ctx)).toBe("<tmp>/out.txt");
    // Random IDs (nanoid, Math.random) of any shape
    expect(normalizePath("/tmp/eKW-Hq_9xLp2/ssr/a.js", ctx)).toBe("<tmp>/*");
    expect(normalizePath("/tmp/Xk2p", ctx)).toBe("<tmp>/*");
  });

  test("collapses timestamps and IDs everywhere, but keeps real names", () => {
    expect(normalizePath("/home/dev/.npm/_logs/2026-12-20T10_27_14_539Z-debug-0.log", ctx)).toBe(
      "~/.npm/_logs/*-debug-0.log",
    );
    expect(
      normalizePath(
        "/work/app/node_modules/.vite-temp/vitest.config.ts.timestamp-1797765883809-fa025749b6009.mjs",
        ctx,
      ),
    ).toBe("<root>/node_modules/.vite-temp/vitest.config.ts.timestamp-*.mjs");
    expect(normalizePath("/work/app/src/base64.ts", ctx)).toBe("<root>/src/base64.ts");
  });

  test("does not mistake a sibling folder for the project", () => {
    expect(normalizePath("/work/app-old/a.ts", ctx)).toBe("/work/app-old/a.ts");
  });
});

describe("collapseRandom", () => {
  test("keeps ordinary words", () => {
    expect(collapseRandom("node_modules")).toBe("node_modules");
    expect(collapseRandom("snapshot.json")).toBe("snapshot.json");
    expect(collapseRandom("base64.ts")).toBe("base64.ts");
  });

  test("replaces IDs and timestamps", () => {
    expect(collapseRandom("3f2c9a1e-77aa-4b1c-9d2e-0123456789ab")).toBe("*");
    expect(collapseRandom("run-1734567890")).toBe("run-*");
  });
});

describe("normalizeHost", () => {
  test("folds local test servers into one entry", () => {
    expect(normalizeHost("127.0.0.1", 53122)).toBe("localhost:*");
    expect(normalizeHost("localhost", 3000)).toBe("localhost:*");
    expect(normalizeHost("::1", 8080)).toBe("localhost:*");
    expect(normalizeHost(undefined, 80)).toBe("localhost:*");
  });

  test("keeps real hosts and ports", () => {
    expect(normalizeHost("API.Example.com", 443)).toBe("api.example.com:443");
  });
});

describe("packageOf", () => {
  test("finds the package, scoped or not, through pnpm's layout", () => {
    expect(packageOf("/app/node_modules/axios/lib/index.js")).toBe("axios");
    expect(packageOf("/app/node_modules/@scope/pkg/dist/x.js")).toBe("@scope/pkg");
    expect(packageOf("/app/node_modules/.pnpm/a@1.0.0/node_modules/a/index.js")).toBe("a");
    expect(packageOf("/app/src/index.ts")).toBeUndefined();
  });
});

describe("isSensitive", () => {
  test("flags keys, tokens and .env files", () => {
    for (const file of [
      "~/.ssh/id_ed25519",
      "~/.aws/credentials",
      "<root>/.env",
      "<root>/.env.production",
      "~/.npmrc",
      "<root>/certs/server.key",
    ]) {
      expect(isSensitive(file), file).toBe(true);
    }
  });

  test("ignores ordinary files and .env examples", () => {
    for (const file of ["<root>/src/env.ts", "<root>/.env.example", "<root>/package.json"]) {
      expect(isSensitive(file), file).toBe(false);
    }
  });
});
