// Source purity test (Requirements 2.1, 2.2, 2.3, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13).
//
// Every Source_Module (each `.ts` file under `src/` that is neither a
// `*.test.ts` file nor under `src/testing/`) must stay pure and browser-safe:
// it imports only other Source_Modules, never touches Node APIs, and never
// reads the clock, random numbers, timers, the network or the environment.
//
// The scanner works on the TypeScript AST, not on regexes, so comments, string
// literals, template text and regex literals are ignored automatically.
// `node:fs`, `node:path` and `node:url` are used here only to read the
// package's own source files; this file is a `*.test.ts`, which Requirement 2.1
// exempts.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

/** Globals a Source_Module must never use as code (Requirement 2.11). */
const FORBIDDEN_GLOBALS: ReadonlySet<string> = new Set([
  "process",
  "Buffer",
  "Date",
  "setTimeout",
  "setInterval",
  "fetch",
]);

/** The only non-ECMAScript global allowed, and the only module that may use it (Requirement 2.2). */
const URL_SEARCH_PARAMS = "URLSearchParams";
const URL_SEARCH_PARAMS_MODULE = "src/request.ts";

export interface ScanOptions {
  /**
   * Whether `URLSearchParams` is allowed in this file. Defaults to true only
   * for `src/request.ts`.
   */
  readonly allowUrlSearchParams?: boolean;
}

/**
 * True when the identifier is only a *name* (a property key, a member name, the
 * right side of a qualified name), not a reference to a binding or global.
 *
 * Kept deliberately small. Not listed, so flagged as code to be safe:
 * import/export specifier names (an imported binding called `Date` would
 * shadow the global), shorthand properties (`{ fetch }` reads the binding),
 * variable/parameter/function declarations, and type references.
 */
function isNameOnly(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (ts.isPropertyAccessExpression(parent)) return parent.name === node; // x.Date
  if (ts.isQualifiedName(parent)) return parent.right === node; // ns.Date in a type
  if (ts.isPropertyAssignment(parent)) return parent.name === node; // { fetch: 1 }
  if (ts.isPropertySignature(parent)) return parent.name === node;
  if (ts.isPropertyDeclaration(parent)) return parent.name === node;
  if (ts.isMethodDeclaration(parent)) return parent.name === node;
  if (ts.isMethodSignature(parent)) return parent.name === node;
  if (ts.isGetAccessorDeclaration(parent)) return parent.name === node;
  if (ts.isSetAccessorDeclaration(parent)) return parent.name === node;
  if (ts.isEnumMember(parent)) return parent.name === node;
  // `const { fetch: f } = x` names a property of x; `propertyName` is the key side.
  if (ts.isBindingElement(parent)) return parent.propertyName === node;
  return false;
}

function isStringLike(node: ts.Node): node is ts.StringLiteral | ts.NoSubstitutionTemplateLiteral {
  return ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node);
}

/**
 * Scan one Source_Module and return its violations, one string per violation,
 * each starting `<file>: `. Pure: no filesystem access.
 *
 * @param fileRelativeToPackage the file's path relative to `packages/protocol`,
 *   with forward slashes (for example `src/text.ts`). Relative specifiers are
 *   resolved against its directory.
 * @param sourceText the file's text.
 */
export function scanSource(
  fileRelativeToPackage: string,
  sourceText: string,
  options: ScanOptions = {},
): string[] {
  const file = fileRelativeToPackage;
  const allowUrlSearchParams =
    options.allowUrlSearchParams ?? file === URL_SEARCH_PARAMS_MODULE;
  const fileDir = path.posix.dirname(file);
  const violations: string[] = [];

  const sourceFile = ts.createSourceFile(
    file,
    sourceText,
    ts.ScriptTarget.ES2023,
    true,
    ts.ScriptKind.TS,
  );

  const checkSpecifier = (specifier: string): void => {
    if (specifier.startsWith("node:")) {
      violations.push(`${file}: node: specifier "${specifier}"`);
      return;
    }
    if (!specifier.startsWith("./")) {
      violations.push(`${file}: ${specifier}`);
      return;
    }
    const resolved = path.posix.normalize(path.posix.join(fileDir, specifier));
    const intoTesting = resolved === "src/testing" || resolved.startsWith("src/testing/");
    const isTestFile = resolved.endsWith(".test.js") || resolved.endsWith(".test.ts");
    const outsideSrc = !resolved.startsWith("src/");
    if (intoTesting || isTestFile || outsideSrc) {
      violations.push(`${file}: ${specifier}`);
    }
  };

  const checkSpecifierNode = (node: ts.Expression | undefined): void => {
    if (node !== undefined && isStringLike(node)) {
      checkSpecifier(node.text);
    } else {
      violations.push(`${file}: dynamic import with non-literal specifier`);
    }
  };

  const visit = (node: ts.Node): void => {
    // import ... from "x"; import "x"
    if (ts.isImportDeclaration(node)) {
      checkSpecifierNode(node.moduleSpecifier);
    }
    // export ... from "x"; export * from "x"; export * as ns from "x"
    else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      checkSpecifierNode(node.moduleSpecifier);
    }
    // import x = require("x")
    else if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      checkSpecifierNode(node.moduleReference.expression);
    }
    // import("x")
    else if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      checkSpecifierNode(node.arguments[0]);
    }
    // type X = import("x").Y
    else if (ts.isImportTypeNode(node)) {
      const arg = node.argument;
      if (ts.isLiteralTypeNode(arg) && isStringLike(arg.literal)) {
        checkSpecifier(arg.literal.text);
      } else {
        violations.push(`${file}: dynamic import with non-literal specifier`);
      }
    }
    // Math.random
    else if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Math" &&
      node.name.text === "random"
    ) {
      violations.push(`${file}: Math.random`);
    }
    // Math["random"]
    else if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "Math" &&
      isStringLike(node.argumentExpression) &&
      node.argumentExpression.text === "random"
    ) {
      violations.push(`${file}: Math.random`);
    }

    // Forbidden globals used as code.
    if (ts.isIdentifier(node) && !isNameOnly(node)) {
      const name = node.text;
      if (FORBIDDEN_GLOBALS.has(name)) {
        violations.push(`${file}: ${name}`);
      } else if (name === URL_SEARCH_PARAMS && !allowUrlSearchParams) {
        violations.push(`${file}: ${name}`);
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

const SRC_DIR = fileURLToPath(new URL(".", import.meta.url));
const PACKAGE_DIR = path.resolve(SRC_DIR, "..");

/** Convert an absolute path to a forward-slash path relative to `packages/protocol`. */
function relativeToPackage(absolute: string): string {
  return path.relative(PACKAGE_DIR, absolute).split(path.sep).join("/");
}

/**
 * List every Source_Module under `src/`, sorted: all `.ts` files except
 * `*.test.ts` and anything under `src/testing/`. Returns paths relative to
 * `packages/protocol` with forward slashes.
 */
export function listSourceModules(): string[] {
  const found: string[] = [];
  const walk = (dir: string): void => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const absolute = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (absolute === path.join(SRC_DIR, "testing")) continue;
        walk(absolute);
      } else if (entry.isFile() && entry.name.endsWith(".ts") && !entry.name.endsWith(".test.ts")) {
        found.push(relativeToPackage(absolute));
      }
    }
  };
  walk(SRC_DIR);
  return found.sort();
}

const EXPECTED_MODULES: readonly string[] = [
  "index.ts",
  "result.ts",
  "gsm7.ts",
  "request.ts",
  "text.ts",
  "reply.ts",
  "http.ts",
  "screen.ts",
  "config.ts",
  "timing.ts",
  "back.ts",
];

describe("source purity", () => {
  it("lists every Source_Module, sorted, and none of the test files", () => {
    const modules = listSourceModules();
    expect(modules.length).toBeGreaterThan(0);
    expect(modules).toEqual([...modules].sort());
    for (const name of EXPECTED_MODULES) {
      expect(modules).toContain(`src/${name}`);
    }
    expect(modules.filter((m) => m.endsWith(".test.ts") || m.startsWith("src/testing/"))).toEqual([]);
  });

  it("finds no impure imports, globals or test-code imports in any Source_Module", () => {
    const violations: string[] = [];
    for (const file of listSourceModules()) {
      const text = fs.readFileSync(path.join(PACKAGE_DIR, file), "utf8");
      violations.push(...scanSource(file, text));
    }
    expect(violations).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Scanner fixtures (Requirements 2.9, 2.10, 2.11, 2.13).
//
// Each fixture is an in-memory source. No filesystem access, no clock.
// ---------------------------------------------------------------------------

describe("scanSource fixtures", () => {
  const FILE = "src/fixture.ts";

  interface FlaggedFixture {
    readonly name: string;
    readonly file: string;
    readonly source: string;
    /** The specifier or identifier the violation must name. */
    readonly names: string;
    /** The exact violation entry in the documented format. */
    readonly entry: string;
  }

  const flagged: readonly FlaggedFixture[] = [
    {
      name: "node: import",
      file: FILE,
      source: `import fs from "node:fs";`,
      names: "node:fs",
      entry: `${FILE}: node: specifier "node:fs"`,
    },
    {
      name: "await import of a node: module",
      file: FILE,
      source: `async function load() { return await import("node:fs"); }`,
      names: "node:fs",
      entry: `${FILE}: node: specifier "node:fs"`,
    },
    {
      name: "top-level await import of a node: module",
      file: FILE,
      source: `const m = await import("node:fs");\nexport { m };`,
      names: "node:fs",
      entry: `${FILE}: node: specifier "node:fs"`,
    },
    {
      name: "parent-directory import",
      file: FILE,
      source: `import x from "../x.js";`,
      names: "../x.js",
      entry: `${FILE}: ../x.js`,
    },
    {
      name: "bare package import",
      file: FILE,
      source: `import { z } from "zod";`,
      names: "zod",
      entry: `${FILE}: zod`,
    },
    {
      name: "import from src/testing",
      file: FILE,
      source: `import { a } from "./testing/generators.js";`,
      names: "./testing/generators.js",
      entry: `${FILE}: ./testing/generators.js`,
    },
    {
      name: "side-effect import from src/testing",
      file: "src/a.ts",
      source: `import "./testing/x.js";`,
      names: "./testing/x.js",
      entry: `src/a.ts: ./testing/x.js`,
    },
    {
      name: "specifier that climbs out of a subfolder into src/testing",
      file: "src/sub/a.ts",
      source: `import { a } from "./../testing/x.js";`,
      names: "./../testing/x.js",
      entry: `src/sub/a.ts: ./../testing/x.js`,
    },
    {
      name: "specifier that climbs out of src/",
      file: "src/a.ts",
      source: `import { a } from "./../../outside.js";`,
      names: "./../../outside.js",
      entry: `src/a.ts: ./../../outside.js`,
    },
    {
      name: "../src/testing path (caught by the outside-./ rule)",
      file: "src/a.ts",
      source: `import "../src/testing/x.js";`,
      names: "../src/testing/x.js",
      entry: `src/a.ts: ../src/testing/x.js`,
    },
    {
      name: "export-from a .test.js file",
      file: FILE,
      source: `export * from "./text.test.js";`,
      names: "./text.test.js",
      entry: `${FILE}: ./text.test.js`,
    },
    {
      name: "import of ./index.test.js",
      file: FILE,
      source: `import { x } from "./index.test.js";`,
      names: "./index.test.js",
      entry: `${FILE}: ./index.test.js`,
    },
    {
      name: "dynamic import with a non-literal specifier",
      file: FILE,
      source: `const name = "x";\nconst p = import("./" + name);\nexport { p };`,
      names: "dynamic import with non-literal specifier",
      entry: `${FILE}: dynamic import with non-literal specifier`,
    },
    {
      name: "import = require",
      file: FILE,
      source: `import x = require("fs");`,
      names: "fs",
      entry: `${FILE}: fs`,
    },
    {
      name: "Date.now()",
      file: FILE,
      source: `export const t = Date.now();`,
      names: "Date",
      entry: `${FILE}: Date`,
    },
    {
      name: "new Date()",
      file: FILE,
      source: `export const d = new Date();`,
      names: "Date",
      entry: `${FILE}: Date`,
    },
    {
      name: "Math.random()",
      file: FILE,
      source: `export const r = Math.random();`,
      names: "Math.random",
      entry: `${FILE}: Math.random`,
    },
    {
      name: 'Math["random"]()',
      file: FILE,
      source: `export const r = Math["random"]();`,
      names: "Math.random",
      entry: `${FILE}: Math.random`,
    },
    {
      name: "setTimeout",
      file: FILE,
      source: `declare const f: () => void;\nsetTimeout(f, 1);`,
      names: "setTimeout",
      entry: `${FILE}: setTimeout`,
    },
    {
      name: "setInterval",
      file: FILE,
      source: `declare const f: () => void;\nsetInterval(f, 1);`,
      names: "setInterval",
      entry: `${FILE}: setInterval`,
    },
    {
      name: "process.env.X",
      file: FILE,
      source: `export const v = process.env.X;`,
      names: "process",
      entry: `${FILE}: process`,
    },
    {
      name: "fetch(u)",
      file: FILE,
      source: `declare const u: string;\nfetch(u);`,
      names: "fetch",
      entry: `${FILE}: fetch`,
    },
    {
      name: "Buffer.from",
      file: FILE,
      source: `export const b = Buffer.from("");`,
      names: "Buffer",
      entry: `${FILE}: Buffer`,
    },
    {
      name: "URLSearchParams outside request.ts",
      file: "src/text.ts",
      source: `export const p = new URLSearchParams("a=1");`,
      names: "URLSearchParams",
      entry: `src/text.ts: URLSearchParams`,
    },
  ];

  it.each(flagged)("flags $name", ({ file, source, names, entry }) => {
    const violations = scanSource(file, source);
    // Names the file (the first argument) and the specifier or identifier.
    expect(violations.length).toBeGreaterThan(0);
    expect(
      violations.some((v) => v.startsWith(`${file}: `) && v.includes(names)),
    ).toBe(true);
    // Exact entry in the documented format, and nothing else.
    expect(violations).toEqual([entry]);
  });

  const clean: readonly { readonly name: string; readonly source: string }[] = [
    { name: "a line comment mentioning Date.now()", source: `// Date.now()` },
    { name: "a block comment mentioning process", source: `/* process */` },
    { name: "a string literal 'process'", source: `const s = "process";` },
    { name: "a no-substitution template 'fetch'", source: "const t = `fetch`;" },
    { name: "template text 'Date' with a substitution", source: "const t = `Date ${1}`;" },
    { name: "a regex literal /Date/", source: `const r = /Date/;` },
    { name: "obj.Date member access", source: `declare const obj: { Date: number };\nobj.Date;` },
    { name: "x.process member access", source: `declare const x: { process: number };\nx.process;` },
    { name: "an object key named fetch", source: `const o = { fetch: 1 };` },
    { name: "a class method named fetch", source: `class A { fetch() {} }` },
    { name: "an interface property named Date", source: `interface I { Date: number }` },
    { name: "a parameter named fetchResult", source: `export function f(fetchResult: number): number { return fetchResult; }` },
    { name: "a relative import", source: `import { ok } from "./result.js";` },
    { name: "a relative export-from", source: `export { parseText } from "./text.js";` },
    { name: "a type-only import", source: `import type { Result } from "./result.js";` },
    { name: "a dynamic import of a relative literal", source: `export const p = import("./result.js");` },
  ];

  it.each(clean)("does not flag $name", ({ source }) => {
    expect(scanSource(FILE, source)).toEqual([]);
  });

  it("allows URLSearchParams in src/request.ts", () => {
    expect(scanSource("src/request.ts", `export const p = new URLSearchParams("a=1");`)).toEqual([]);
  });

  it("honours the allowUrlSearchParams option in both directions", () => {
    const source = `export const p = new URLSearchParams("a=1");`;
    expect(scanSource("src/text.ts", source, { allowUrlSearchParams: true })).toEqual([]);
    expect(scanSource("src/request.ts", source, { allowUrlSearchParams: false })).toEqual([
      "src/request.ts: URLSearchParams",
    ]);
  });

  it("returns [] for several clean lines together", () => {
    const source = [
      `// Date.now() in a comment`,
      `import { ok } from "./result.js";`,
      `import type { Result } from "./result.js";`,
      `const s = "process";`,
      "const t = `fetch`;",
      `const r = /Date/;`,
      `const o = { fetch: 1 };`,
      `export { ok, s, t, r, o };`,
      `export type { Result };`,
    ].join("\n");
    expect(scanSource(FILE, source)).toEqual([]);
  });

  it("returns exactly the one violation when a violation is mixed with clean lines", () => {
    const source = [
      `import { ok } from "./result.js";`,
      `const s = "process";`,
      `export const t = Date.now();`,
      `const o = { fetch: 1 };`,
      `export { ok, s, o };`,
    ].join("\n");
    expect(scanSource(FILE, source)).toEqual([`${FILE}: Date`]);
  });

  it("reports every violation, in source order, when several are present", () => {
    const source = [
      `import fs from "node:fs";`,
      `import x from "../x.js";`,
      `export const t = Date.now();`,
    ].join("\n");
    expect(scanSource(FILE, source)).toEqual([
      `${FILE}: node: specifier "node:fs"`,
      `${FILE}: ../x.js`,
      `${FILE}: Date`,
    ]);
  });
});
