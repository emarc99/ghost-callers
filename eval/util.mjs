// Paths and the "was this file run directly?" check shared by the eval scripts.

import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const EVAL_DIR = fileURLToPath(new URL("./", import.meta.url));
export const REPO_ROOT = fileURLToPath(new URL("../", import.meta.url));
export const DEFAULT_RUNS_DIR = resolve(EVAL_DIR, "runs");
export const DEFAULT_SUMMARY_PATH = resolve(EVAL_DIR, "summary.json");

/** True when the module at `metaUrl` is the script node was started with. Never throws. */
export function isMain(metaUrl) {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(metaUrl));
  } catch {
    return false;
  }
}
