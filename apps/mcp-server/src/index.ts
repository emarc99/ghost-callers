#!/usr/bin/env node
/**
 * Process entry point. The only file that touches process, node:fs and stdio.
 * stdout carries protocol messages only. Logs go to stderr and never include
 * env values, URLs or headers.
 */

import { readFileSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseEnv } from "node:util";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createReportStore } from "./deps.js";
import type { ServerDeps } from "./deps.js";
import { overlayEnv } from "./env.js";
import { createGhostCallersServer } from "./tools.js";

/**
 * Reads the repo-root `.env`, resolved from this file (`src/` and `dist/` are
 * the same depth), so it works from any launch directory. Returns `{}` when it
 * is missing or unreadable.
 */
function readDotEnv(): Record<string, string | undefined> {
  try {
    return parseEnv(readFileSync(new URL("../../../.env", import.meta.url), "utf8"));
  } catch {
    return {};
  }
}

async function main(): Promise<void> {
  const deps: ServerDeps = {
    env: overlayEnv(process.env, readDotEnv()),
    fetch: globalThis.fetch,
    now: () => performance.now(),
    loadPersonas,
    writeFile: async (path, data) => {
      const target = resolve(process.cwd(), path);
      await mkdir(dirname(target), { recursive: true });
      await writeFile(target, data, "utf8");
    },
    readFile: (path) => readFile(resolve(process.cwd(), path), "utf8"),
    store: createReportStore(),
  };

  const server = createGhostCallersServer(deps);
  await server.connect(new StdioServerTransport());
  console.error("ghost_callers MCP server ready on stdio");
}

main().catch(() => {
  console.error("ghost_callers MCP server failed to start.");
  process.exitCode = 1;
});
