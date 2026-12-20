import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, test } from "vitest";
import { findMadeUpApis, packageName, parseImports } from "./apis.js";
import type { FileChange } from "./changes.js";

describe("parseImports", () => {
  test("reads ESM imports and requires", () => {
    const found = parseImports(`import fs from "node:fs";
import * as path from "node:path";
import def, { a, b as c, type T } from "pkg";
import type { Only } from "types-only";
const lib = require("lib");
const { x, y: z } = require("other");
`);
    expect(found.map((b) => [b.local, b.imported, b.specifier, b.line])).toEqual([
      ["fs", "default", "node:fs", 1],
      ["path", "*", "node:path", 2],
      ["def", "default", "pkg", 3],
      ["a", "a", "pkg", 3],
      ["c", "b", "pkg", 3],
      ["lib", "*", "lib", 5],
      ["x", "x", "other", 6],
      ["z", "y", "other", 6],
    ]);
  });

  test("packageName", () => {
    expect(packageName("lodash/fp")).toBe("lodash");
    expect(packageName("@scope/pkg/sub")).toBe("@scope/pkg");
  });
});

describe("findMadeUpApis", () => {
  let root: string;

  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "ghostdiff-apis-"));
    // A CommonJS package and an ESM-only package, as installed.
    const cjs = path.join(root, "node_modules/left-pad-cjs");
    await mkdir(cjs, { recursive: true });
    await writeFile(path.join(cjs, "package.json"), '{"name":"left-pad-cjs","main":"index.js"}');
    await writeFile(
      path.join(cjs, "index.js"),
      "exports.pad = (s) => s; exports.padStart = (s) => s;",
    );
    const esm = path.join(root, "node_modules/esm-only");
    await mkdir(esm, { recursive: true });
    await writeFile(
      path.join(esm, "package.json"),
      '{"name":"esm-only","type":"module","exports":{".":{"import":"./index.js"}}}',
    );
    await writeFile(
      path.join(esm, "index.js"),
      "export function parse(x) { return x; }\nexport default { parse };",
    );
    await writeFile(
      path.join(root, "tsconfig.json"),
      '{ "compilerOptions": { "paths": { "@app/*": ["src/*"] } } }',
    );
  });

  afterAll(() => rm(root, { recursive: true, force: true }));

  async function check(file: string, source: string, addedLines?: number[]) {
    await mkdir(path.dirname(path.join(root, file)), { recursive: true });
    await writeFile(path.join(root, file), source);
    const lines = source.split("\n");
    const added = (addedLines ?? lines.map((_, i) => i + 1)).map((line) => ({
      line,
      code: lines[line - 1] ?? "",
    }));
    const changes: FileChange[] = [
      { file, status: "modified", hunks: [{ newStart: 1, removed: [], added }] },
    ];
    return findMadeUpApis(root, changes);
  }

  test("finds made-up exports, methods and packages", async () => {
    const found = await check(
      "src/a.ts",
      `import { pad, padBoth } from "left-pad-cjs";
import { parse, parseStrict } from "esm-only";
import fs from "node:fs";
import missing from "totally-made-up-pkg";
import util from "@app/util";
export const r = [pad("x"), padBoth("x"), parse(1), parseStrict(1), fs.readFileAsync("x"), fs.readFileSync("x"), missing];
`,
    );
    expect(found.map((f) => [f.rule, f.line, f.message])).toEqual([
      [
        "missing-export",
        1,
        '"left-pad-cjs" has no export named "padBoth" in the installed version.',
      ],
      [
        "missing-export",
        2,
        '"esm-only" has no export named "parseStrict" in the installed version.',
      ],
      ["missing-member", 6, '"node:fs" has no function "readFileAsync" in the installed version.'],
      [
        "missing-package",
        4,
        'Package "totally-made-up-pkg" is not installed. If it was made up, an attacker can publish a package with that name.',
      ],
    ]);
  });

  test("only checks lines the change added", async () => {
    const found = await check(
      "src/b.ts",
      `import fs from "node:fs";
export const old = () => fs.readFileAsync("x");
export const now = () => fs.readFileSync("x");
`,
      [3],
    );
    expect(found).toEqual([]);
  });

  test("skips TypeScript named imports used only as types", async () => {
    const found = await check(
      "src/c.ts",
      `import { Options } from "left-pad-cjs";
export function f(o: Options): void {}
`,
    );
    expect(found).toEqual([]);
  });

  test("skips test files", async () => {
    const found = await check("src/d.test.ts", 'import { nope } from "left-pad-cjs";\nnope();\n');
    expect(found).toEqual([]);
  });
});
