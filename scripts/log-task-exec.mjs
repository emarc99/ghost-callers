#!/usr/bin/env node
// PostTaskExec hook: append one UTC timestamped line to docs/TASK_LOG.md.
// One synchronous append, no stdin read, never fails the hook.
import { appendFileSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

try {
  const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  const file = resolve(root, "docs", "TASK_LOG.md");
  mkdirSync(dirname(file), { recursive: true });
  if (!existsSync(file)) writeFileSync(file, "# Task log\n\n", { flag: "wx" });
  const stamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  appendFileSync(file, `- ${stamp} spec task completed\n`);
} catch {
  // Logging must never block or slow a spec wave.
}
process.exit(0);