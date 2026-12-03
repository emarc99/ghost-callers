// Property 12: The browser bundle stays inside the boundary.
// Offline and deterministic: a static scan of the files on disk, the pure
// specifier check, the CSP hook output and the two font package files.
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import ts from "typescript";
import type { IndexHtmlTransformContext, HtmlTagDescriptor } from "vite";
import { describe, expect, it } from "vitest";
import {
  CSP,
  RUNTIME_ALLOWED,
  TYPE_ONLY_ALLOWED,
  contentSecurityPolicy,
  forbiddenSpecifier,
} from "./plugins";

const WEB_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC_DIR = path.join(WEB_ROOT, "src");
const SOURCES_FILE = "runs/sources.ts";
const ENGINE = "@ghost-callers/haunted-bank/engine";
const BANNED_GLOBALS = new Set(["process", "require", "Buffer"]);
const FC_OPTIONS = { seed: 919, numRuns: 100 } as const;

// ---------------------------------------------------------------------------
// Static scanner
// ---------------------------------------------------------------------------

interface ImportRef {
  readonly specifier: string;
  readonly typeOnly: boolean;
  readonly kind: "import" | "export-from" | "dynamic" | "import-type" | "import-equals";
}

interface ScanResult {
  readonly imports: readonly ImportRef[];
  /** One entry per `import.meta.glob` call; each holds that call's patterns (`<non-literal>` when not a string). */
  readonly globs: readonly (readonly string[])[];
  /** Names of `process`, `require` and `Buffer` used as identifiers. */
  readonly bannedGlobals: readonly string[];
}

const NON_LITERAL = "<non-literal>";

function stringOf(node: ts.Node | undefined): string | null {
  if (node !== undefined && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))) {
    return node.text;
  }
  return null;
}

function isPropertyNameOnly(node: ts.Identifier): boolean {
  const parent = node.parent;
  return (
    (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
    (ts.isPropertyAssignment(parent) && parent.name === node) ||
    (ts.isPropertySignature(parent) && parent.name === node) ||
    (ts.isMethodDeclaration(parent) && parent.name === node) ||
    (ts.isMethodSignature(parent) && parent.name === node) ||
    (ts.isQualifiedName(parent) && parent.right === node)
  );
}

function isImportMetaGlob(node: ts.CallExpression): boolean {
  const callee = node.expression;
  return (
    ts.isPropertyAccessExpression(callee) &&
    callee.name.text === "glob" &&
    ts.isMetaProperty(callee.expression) &&
    callee.expression.keywordToken === ts.SyntaxKind.ImportKeyword
  );
}

function scanSource(fileName: string, text: string): ScanResult {
  const kind = fileName.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, kind);
  const imports: ImportRef[] = [];
  const globs: string[][] = [];
  const bannedGlobals: string[] = [];

  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      imports.push({
        specifier: stringOf(node.moduleSpecifier) ?? NON_LITERAL,
        typeOnly: node.importClause?.isTypeOnly === true,
        kind: "import",
      });
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier !== undefined) {
      imports.push({
        specifier: stringOf(node.moduleSpecifier) ?? NON_LITERAL,
        typeOnly: node.isTypeOnly,
        kind: "export-from",
      });
    } else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
      imports.push({
        specifier: stringOf(node.moduleReference.expression) ?? NON_LITERAL,
        typeOnly: node.isTypeOnly,
        kind: "import-equals",
      });
    } else if (ts.isImportTypeNode(node)) {
      const argument = ts.isLiteralTypeNode(node.argument) ? stringOf(node.argument.literal) : null;
      imports.push({ specifier: argument ?? NON_LITERAL, typeOnly: true, kind: "import-type" });
    } else if (ts.isCallExpression(node)) {
      if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
        imports.push({ specifier: stringOf(node.arguments[0]) ?? NON_LITERAL, typeOnly: false, kind: "dynamic" });
      } else if (isImportMetaGlob(node)) {
        const first = node.arguments[0];
        if (first !== undefined && ts.isArrayLiteralExpression(first)) {
          globs.push(first.elements.map((element) => stringOf(element) ?? NON_LITERAL));
        } else {
          globs.push([stringOf(first) ?? NON_LITERAL]);
        }
      }
    } else if (ts.isIdentifier(node) && BANNED_GLOBALS.has(node.text) && !isPropertyNameOnly(node)) {
      bannedGlobals.push(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return { imports, globs, bannedGlobals };
}

// ---------------------------------------------------------------------------
// Files on disk
// ---------------------------------------------------------------------------

/** Paths relative to `src`, with forward slashes. */
function listSrcFiles(): string[] {
  return readdirSync(SRC_DIR, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => path.relative(SRC_DIR, path.join(entry.parentPath, entry.name)).split(path.sep).join("/"))
    .sort();
}

const CODE_FILE = /\.(?:ts|tsx)$/;
const TEST_FILE = /\.test\.tsx?$/;

function isTestSupport(rel: string): boolean {
  return TEST_FILE.test(rel) || rel.startsWith("testing/");
}

function isRelativeInsideSrc(fromRel: string, specifier: string): boolean {
  if (!specifier.startsWith(".")) return false;
  const withoutQuery = specifier.split(/[?#]/, 1)[0] ?? specifier;
  const resolved = path.resolve(path.dirname(path.join(SRC_DIR, fromRel)), withoutQuery);
  const relative = path.relative(SRC_DIR, resolved);
  return relative !== "" && !relative.startsWith("..") && !path.isAbsolute(relative);
}

function readSrc(rel: string): string {
  return readFileSync(path.join(SRC_DIR, rel), "utf8");
}

/** Boundary violations of one Runtime_Source file. */
function runtimeViolations(rel: string, text: string): string[] {
  const problems: string[] = [];
  const scan = scanSource(rel, text);
  for (const ref of scan.imports) {
    const where = `${rel}: ${ref.kind} "${ref.specifier}"`;
    const reason = forbiddenSpecifier(ref.specifier);
    if (reason !== null) {
      problems.push(`${where} is forbidden (${reason})`);
      continue;
    }
    if (ref.specifier.startsWith(".")) {
      if (!isRelativeInsideSrc(rel, ref.specifier)) problems.push(`${where} leaves apps/web/src`);
      continue;
    }
    const allowed = ref.typeOnly ? TYPE_ONLY_ALLOWED : RUNTIME_ALLOWED;
    if (!allowed.includes(ref.specifier)) {
      problems.push(`${where} is not in the ${ref.typeOnly ? "type-only" : "runtime"} allow-list`);
    }
  }
  scan.globs.forEach((patterns) => {
    if (rel !== SOURCES_FILE) problems.push(`${rel}: import.meta.glob is only allowed in src/${SOURCES_FILE}`);
    for (const pattern of patterns) {
      if (!pattern.startsWith("!") && !pattern.endsWith(".json")) {
        problems.push(`${rel}: positive glob pattern "${pattern}" does not end in .json`);
      }
    }
  });
  for (const name of new Set(scan.bannedGlobals)) {
    problems.push(`${rel}: references ${name}`);
  }
  return problems;
}

/** Violations of the rule that tests and testing helpers reach the Haunted_Bank only through /engine. */
function testSupportViolations(rel: string, text: string): string[] {
  return scanSource(rel, text)
    .imports.filter(
      (ref) =>
        (ref.specifier === "@ghost-callers/haunted-bank" || ref.specifier.startsWith("@ghost-callers/haunted-bank/")) &&
        ref.specifier !== ENGINE,
    )
    .map((ref) => `${rel}: ${ref.kind} "${ref.specifier}" must be "${ENGINE}"`);
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("Property 12: The browser bundle stays inside the boundary", () => {
  // **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 12.4, 12.5, 18.4**

  describe("static scan of the Runtime_Source", () => {
    const files = listSrcFiles();
    const runtimeFiles = files.filter((rel) => CODE_FILE.test(rel) && !isTestSupport(rel));
    const supportFiles = files.filter((rel) => CODE_FILE.test(rel) && isTestSupport(rel));

    it("finds the app entry files, so the scan is not vacuous", () => {
      expect(runtimeFiles).toEqual(expect.arrayContaining(["App.tsx", "config.ts", "main.tsx"]));
    });

    it("imports only relative paths inside src or allowed specifiers, and uses no Node-only global", () => {
      const violations = runtimeFiles.flatMap((rel) => runtimeViolations(rel, readSrc(rel)));
      expect(violations).toEqual([]);
    });

    it("keeps import.meta.glob out of every file except src/runs/sources.ts, with .json patterns only", () => {
      const globFiles = runtimeFiles.filter((rel) => scanSource(rel, readSrc(rel)).globs.length > 0);
      expect(globFiles.filter((rel) => rel !== SOURCES_FILE)).toEqual([]);
      // sources.ts arrives in a later task; when it exists its patterns are checked above.
      for (const rel of globFiles) {
        for (const patterns of scanSource(rel, readSrc(rel)).globs) {
          for (const pattern of patterns.filter((p) => !p.startsWith("!"))) {
            expect(pattern.endsWith(".json")).toBe(true);
          }
        }
      }
    });

    it("lets test files and src/testing reach the Haunted_Bank only through /engine", () => {
      const violations = supportFiles.flatMap((rel) => testSupportViolations(rel, readSrc(rel)));
      expect(violations).toEqual([]);
    });
  });

  describe("the scanner itself", () => {
    it("tells import type apart from runtime imports and finds export-from and dynamic imports", () => {
      const scan = scanSource(
        "x.ts",
        [
          `import type { A } from "@ghost-callers/guard";`,
          `import { type B } from "@ghost-callers/phone";`,
          `import C from "react";`,
          `import "./styles.css";`,
          `export { D } from "./d.js";`,
          `export type { E } from "@ghost-callers/callers";`,
          `export * from "hono";`,
          `const f = () => import("./lazy.js");`,
          `const g = (name: string) => import(name);`,
          `type H = import("@ghost-callers/phone").Phone;`,
        ].join("\n"),
      );
      const summary = scan.imports.map((ref) => `${ref.kind}:${ref.typeOnly ? "type" : "runtime"}:${ref.specifier}`);
      expect(summary).toEqual([
        "import:type:@ghost-callers/guard",
        "import:runtime:@ghost-callers/phone",
        "import:runtime:react",
        "import:runtime:./styles.css",
        "export-from:runtime:./d.js",
        "export-from:type:@ghost-callers/callers",
        "export-from:runtime:hono",
        "dynamic:runtime:./lazy.js",
        `dynamic:runtime:${NON_LITERAL}`,
        "import-type:type:@ghost-callers/phone",
      ]);
    });

    it("collects glob patterns and banned globals, and ignores strings, comments and property names", () => {
      const scan = scanSource(
        "x.ts",
        [
          `const a = import.meta.glob(["../a/*.json", "!../a/skip.json"], { import: "default" });`,
          `const b = import.meta.glob("./b/*.txt");`,
          `const c = import.meta.glob(pattern);`,
          `const d = process.env.X; const e = require("fs"); const f = Buffer.from("");`,
          `const ok = obj.process + obj.require; const s = "process require Buffer"; // process`,
        ].join("\n"),
      );
      expect(scan.globs).toEqual([["../a/*.json", "!../a/skip.json"], ["./b/*.txt"], [NON_LITERAL]]);
      expect(scan.bannedGlobals).toEqual(["process", "require", "Buffer"]);
    });

    it("reports a forbidden runtime import, a type-only name used at runtime and an escaping relative path", () => {
      expect(runtimeViolations("a.ts", `import { x } from "hono";`)).toHaveLength(1);
      expect(runtimeViolations("a.ts", `import { x } from "@ghost-callers/guard";`)).toHaveLength(1);
      expect(runtimeViolations("a.ts", `import type { x } from "@ghost-callers/guard";`)).toEqual([]);
      expect(runtimeViolations("a.ts", `import { x } from "../../outside.js";`)).toHaveLength(1);
      expect(runtimeViolations("a.ts", `import u from "./assets/fonts/OFL.txt?url";`)).toEqual([]);
      expect(runtimeViolations("a.ts", `const m = import.meta.glob("./x/*.json");`)).toHaveLength(1);
      expect(runtimeViolations(SOURCES_FILE, `const m = import.meta.glob("./x/*.json");`)).toEqual([]);
      expect(runtimeViolations(SOURCES_FILE, `const m = import.meta.glob("./x/*.js");`)).toHaveLength(1);
    });

    it("flags a testing helper that imports the Haunted_Bank outside /engine", () => {
      expect(testSupportViolations("t.test.ts", `import { s } from "@ghost-callers/haunted-bank";`)).toHaveLength(1);
      expect(testSupportViolations("t.test.ts", `import type { s } from "@ghost-callers/haunted-bank/server";`)).toHaveLength(1);
      expect(testSupportViolations("t.test.ts", `import { s } from "${ENGINE}";`)).toEqual([]);
    });
  });

  describe("forbiddenSpecifier", () => {
    const FORBIDDEN = [
      "node:fs",
      "fs",
      "hono",
      "hono/cors",
      "@hono/node-server",
      "@ghost-callers/haunted-bank",
      "@ghost-callers/haunted-bank/server",
      "@ghost-callers/callers/personas",
      "@ghost-callers/callers/openai",
      "@ghost-callers/phone/gateway",
    ];

    it.each(FORBIDDEN)("returns a reason for %s", (specifier) => {
      const reason = forbiddenSpecifier(specifier);
      expect(typeof reason).toBe("string");
      expect(reason).not.toBe("");
    });

    it("returns null for every allowed specifier", () => {
      for (const specifier of [...RUNTIME_ALLOWED, ...TYPE_ONLY_ALLOWED]) {
        expect(forbiddenSpecifier(specifier), specifier).toBeNull();
      }
    });

    it("returns null for relative paths", () => {
      for (const specifier of ["./App.js", "../config.js", "./assets/fonts/OFL.txt?url", "./styles.css"]) {
        expect(forbiddenSpecifier(specifier), specifier).toBeNull();
      }
    });

    it("rejects every Node built-in, Hono and haunted-bank subpath family, and accepts relative paths", () => {
      const segment = fc.stringMatching(/^[a-z][a-z0-9-]{0,11}$/);
      fc.assert(
        fc.property(segment, (name) => {
          expect(forbiddenSpecifier(`node:${name}`)).not.toBeNull();
          expect(forbiddenSpecifier(`hono/${name}`)).not.toBeNull();
          expect(forbiddenSpecifier(`@hono/${name}`)).not.toBeNull();
          if (name !== "engine") {
            expect(forbiddenSpecifier(`@ghost-callers/haunted-bank/${name}`)).not.toBeNull();
          }
          expect(forbiddenSpecifier(`./${name}.js`)).toBeNull();
          expect(forbiddenSpecifier(`../${name}`)).toBeNull();
        }),
        FC_OPTIONS,
      );
    });
  });

  describe("contentSecurityPolicy", () => {
    it("exports the policy from Requirement 17.2", () => {
      expect(CSP).toBe(
        "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; " +
          "font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'",
      );
    });

    it("transformIndexHtml puts the CSP meta tag first in <head> with the exact CSP string", async () => {
      const plugin = contentSecurityPolicy();
      expect(plugin.apply).toBe("build");
      const hook = plugin.transformIndexHtml;
      expect(hook).toBeDefined();
      const handler = typeof hook === "function" ? hook : hook?.handler;
      expect(typeof handler).toBe("function");
      if (handler === undefined) return;
      const context: IndexHtmlTransformContext = { path: "/index.html", filename: "index.html" };
      // The hook never touches `this`, so no plugin context is needed.
      const result = await handler.call(undefined as never, "<html><head></head><body></body></html>", context);
      const tags: HtmlTagDescriptor[] = Array.isArray(result)
        ? result
        : result !== null && typeof result === "object" && "tags" in result
          ? result.tags
          : [];
      expect(tags).toHaveLength(1);
      const [tag] = tags;
      expect(tag?.tag).toBe("meta");
      expect(tag?.injectTo).toBe("head-prepend");
      expect(tag?.attrs).toEqual({ "http-equiv": "Content-Security-Policy", content: CSP });
    });
  });

  describe("the self-hosted VT323 font", () => {
    const requireFromWeb = createRequire(import.meta.url);

    it("ships OFL.txt as a copy of the @fontsource/vt323 LICENSE", () => {
      const normalize = (value: string): string => value.replace(/\r\n/g, "\n");
      const licence = normalize(readFileSync(requireFromWeb.resolve("@fontsource/vt323/LICENSE"), "utf8"));
      const copy = normalize(readFileSync(path.join(SRC_DIR, "assets", "fonts", "OFL.txt"), "utf8"));
      expect(copy).toBe(licence);
      expect(copy).toContain("SIL Open Font License");
    });

    it("loads 400.css from local files only and declares the VT323 family", () => {
      const css = readFileSync(requireFromWeb.resolve("@fontsource/vt323/400.css"), "utf8");
      expect(css).not.toMatch(/https?:/);
      const urls = [...css.matchAll(/url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/g)].map((match) => match[1] ?? "");
      expect(urls.length).toBeGreaterThan(0);
      for (const url of urls) {
        expect(url.startsWith("./files/"), url).toBe(true);
      }
      expect(css).toContain("font-family: 'VT323'");
    });
  });
});
