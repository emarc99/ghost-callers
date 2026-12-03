// Engine purity test (Requirements 1.3, 7.7).
// The engine entry and every non-test file in src/engine/ must be browser-safe:
// only relative imports or @ghost-callers/protocol, no process, timers or clock.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const ENGINE_DIR = fileURLToPath(new URL(".", import.meta.url));
const ENTRY = path.resolve(ENGINE_DIR, "..", "engine.ts");

function engineFiles(): string[] {
  const files = fs
    .readdirSync(ENGINE_DIR)
    .filter((n) => n.endsWith(".ts") && !n.endsWith(".test.ts"))
    .map((n) => path.join(ENGINE_DIR, n));
  return [ENTRY, ...files];
}

function stripComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
}

function specifiers(text: string): string[] {
  const found: string[] = [];
  const re = /(?:^|\n)\s*(?:import|export)\b[^;]*?\bfrom\s*["']([^"']+)["']|(?:^|\n)\s*import\s*["']([^"']+)["']|\bimport\(\s*["']([^"']+)["']\s*\)/g;
  for (const m of text.matchAll(re)) {
    const s = m[1] ?? m[2] ?? m[3];
    if (s !== undefined) found.push(s);
  }
  return found;
}

describe("engine purity", () => {
  const files = engineFiles();

  it("finds the engine entry and its modules", () => {
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) expect(fs.existsSync(f)).toBe(true);
  });

  it("imports only relative modules or @ghost-callers/protocol", () => {
    const bad: string[] = [];
    for (const f of files) {
      const text = stripComments(fs.readFileSync(f, "utf8"));
      for (const s of specifiers(text)) {
        if (!(s.startsWith("./") || s.startsWith("../") || s === "@ghost-callers/protocol")) {
          bad.push(`${path.basename(f)}: ${s}`);
        }
      }
    }
    expect(bad).toEqual([]);
  });

  it("uses no process, setTimeout or Date.now", () => {
    const bad: string[] = [];
    for (const f of files) {
      const text = stripComments(fs.readFileSync(f, "utf8"));
      for (const word of [/\bprocess\b/, /\bsetTimeout\b/, /\bDate\.now\b/]) {
        if (word.test(text)) bad.push(`${path.basename(f)}: ${word.source}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
