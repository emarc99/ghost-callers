#!/usr/bin/env node
// PreToolUse hook: blocks writes that contain a non-synthetic Nigerian MSISDN
// or an API key. Exit code 2 blocks the tool call; any other code does not.
// The policy message never echoes the matched value.
import { readFileSync } from "node:fs";

const SELF = "scripts/check-no-secrets.mjs";
const PATH_KEYS = ["path", "file_path", "filePath", "targetFile"];
// Text being removed or replaced is not scanned, so a bad value can be deleted.
const SKIP_KEYS = new Set(["oldStr", "old_str", "old_string"]);

// +234 followed by 10 digits, except +2348000000001 to +2348000000099.
const MSISDN = /\+234(?!80000000(?:0[1-9]|[1-9][0-9])\b)\d{10}\b/;
const API_KEYS = [/AIza[0-9A-Za-z_-]{20,}/, /sk-[0-9A-Za-z_-]{20,}/, /gsk_[0-9A-Za-z_-]{20,}/];

function readStdin() {
  try {
    return readFileSync(0, "utf8");
  } catch {
    return "";
  }
}

function collectStrings(value, out, key = "") {
  if (SKIP_KEYS.has(key)) return;
  if (typeof value === "string") out.push(value);
  else if (Array.isArray(value)) for (const v of value) collectStrings(v, out, key);
  else if (value && typeof value === "object") {
    for (const [k, v] of Object.entries(value)) collectStrings(v, out, k);
  }
}

function normalizePath(p) {
  return p.replaceAll("\\", "/").replace(/^\.\//, "");
}

function isSelf(input) {
  return PATH_KEYS.some((k) => {
    const p = input?.[k];
    if (typeof p !== "string") return false;
    const n = normalizePath(p);
    return n === SELF || n.endsWith(`/${SELF}`);
  });
}

const raw = readStdin().trim();
if (raw === "") process.exit(0);

let payload;
try {
  payload = JSON.parse(raw);
} catch {
  process.exit(0);
}

const input = payload?.tool_input ?? payload?.toolInput ?? payload?.toolArgs ?? {};
if (isSelf(input)) process.exit(0);

const texts = [];
collectStrings(input, texts);
const hit = texts.some((t) => MSISDN.test(t) || API_KEYS.some((re) => re.test(t)));

if (hit) {
  process.stderr.write(
    "Blocked by policy: this write contains a non-synthetic Nigerian phone number " +
      "or an API key. Use only +2348000000001 to +2348000000099, and read keys " +
      "from environment variables. Replace the value and try again.\n",
  );
  process.exit(2);
}
process.exit(0);