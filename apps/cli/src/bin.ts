#!/usr/bin/env node
/**
 * Process entry point. The only file that reads process values.
 * Never logs env values or URLs.
 */

import { existsSync, readFileSync } from "node:fs";
import { writeFile } from "node:fs/promises";
import { parseEnv } from "node:util";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { overlayEnv } from "./args.js";
import { EXIT_RUN_FAILURE, runCli } from "./cli.js";
import type { CliDeps } from "./cli.js";

function readDotEnv(): Record<string, string | undefined> {
  const path = ".env";
  if (!existsSync(path)) return {};
  return parseEnv(readFileSync(path, "utf8"));
}

async function main(): Promise<number> {
  const env = overlayEnv(process.env, readDotEnv());
  const deps: CliDeps = {
    argv: process.argv.slice(2),
    env,
    fetch: globalThis.fetch,
    now: () => performance.now(),
    loadPersonas,
    writeFile: (path, data) => writeFile(path, data, "utf8"),
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  };
  return runCli(deps);
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  () => {
    console.error("Run failed: an unexpected error occurred.");
    process.exitCode = EXIT_RUN_FAILURE;
  },
);
