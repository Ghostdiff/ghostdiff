import { describe, expect, test } from "vitest";
import { parseNpmLock, parsePnpmLock, parseYarnLock } from "./deps.js";

describe("parsePnpmLock", () => {
  test("parses v9 format", () => {
    const content = `lockfileVersion: '9.0'

packages:
  '@babel/core@7.24.2':
    resolution: {integrity: sha512-abc}
  express@4.19.2:
    resolution: {integrity: sha512-def}
  '@types/node@22.20.8':
    resolution: {integrity: sha512-ghi}
`;
    const pkgs = parsePnpmLock(content);
    expect(pkgs.get("@babel/core")).toBe("7.24.2");
    expect(pkgs.get("express")).toBe("4.19.2");
    expect(pkgs.get("@types/node")).toBe("22.20.8");
    expect(pkgs.size).toBe(3);
  });

  test("parses v6 format", () => {
    const content = `lockfileVersion: 5.4

packages:
  /@babel/core/7.24.2:
    resolution: {integrity: sha512-abc}
  /express/4.19.2:
    resolution: {integrity: sha512-def}
`;
    const pkgs = parsePnpmLock(content);
    expect(pkgs.get("@babel/core")).toBe("7.24.2");
    expect(pkgs.get("express")).toBe("4.19.2");
  });

  test("stops at the next top-level key", () => {
    const content = `packages:
  foo@1.0.0:
    resolution: {}

snapshots:
  bar@2.0.0:
    deps: {}
`;
    const pkgs = parsePnpmLock(content);
    expect(pkgs.has("foo")).toBe(true);
    expect(pkgs.has("bar")).toBe(false);
  });
});

describe("parseNpmLock", () => {
  test("extracts packages from v3 lockfile", () => {
    const content = JSON.stringify({
      lockfileVersion: 3,
      packages: {
        "": { name: "my-app", version: "1.0.0" },
        "node_modules/express": { version: "4.19.2" },
        "node_modules/@types/node": { version: "22.20.8" },
        "node_modules/express/node_modules/qs": { version: "6.13.0" },
      },
    });
    const pkgs = parseNpmLock(content);
    expect(pkgs.get("express")).toBe("4.19.2");
    expect(pkgs.get("@types/node")).toBe("22.20.8");
    expect(pkgs.get("qs")).toBe("6.13.0");
    expect(pkgs.has("my-app")).toBeFalsy();
  });
});

describe("parseYarnLock", () => {
  test("parses classic yarn.lock", () => {
    const content = `# yarn lockfile v1

"@babel/core@^7.24.2":
  version "7.24.2"
  resolved "https://registry.yarnpkg.com/..."

express@^4.19.2:
  version "4.19.2"
  resolved "https://registry.yarnpkg.com/..."
`;
    const pkgs = parseYarnLock(content);
    expect(pkgs.get("@babel/core")).toBe("7.24.2");
    expect(pkgs.get("express")).toBe("4.19.2");
  });

  test("parses berry yarn.lock", () => {
    const content = `__metadata:
  version: 8

"@babel/core@npm:^7.24.2":
  version: 7.24.2
  resolution: "@babel/core@npm:7.24.2"
`;
    const pkgs = parseYarnLock(content);
    expect(pkgs.get("@babel/core")).toBe("7.24.2");
  });
});
