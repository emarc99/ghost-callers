// Upload_Parser: the pure checks behind "Load Your Own run.json".
//
// Pure and browser-safe: no DOM API, network, clock or randomness. The browser
// glue (file reading, drag events) lives in ./upload-adapter.ts and passes
// only the file size and the file text here.
//
// Every reason is fixed text, optionally followed by a structural path made of
// known field names, `*` and array indices, so no message ever repeats a value
// or a key read from the file.
import type { RunReport } from "@ghost-callers/report";
import { looksLikeRun, validateRunReport } from "./validate.js";

/** The size limit shape the parser needs; satisfied by `UI_CONFIG.upload`. */
export interface UploadLimits {
  readonly maxBytes: number;
}

export type UploadResult =
  | { readonly ok: true; readonly report: RunReport }
  | { readonly ok: false; readonly reason: string };

/** Fixed Upload_Reason text. No value from the file is ever interpolated. */
export const UPLOAD_REASON = Object.freeze({
  tooLarge: "file is too large",
  notJson: "not JSON",
  notRun: "not a run",
  manyFiles: "drop one file at a time",
  unreadable: "could not read the file",
} as const);

/** The Upload_Status text after an accepted upload. */
export const UPLOAD_OK_MESSAGE = "Uploaded run loaded and selected.";

/** The Upload_Status text after a rejected upload. `reason` is an Upload_Reason. */
export function uploadErrorMessage(reason: string): string {
  return `Could not load the file: ${reason}`;
}

/**
 * The pattern from `scripts/check-no-secrets.mjs` line 13: `+234` then 10
 * digits, except the Synthetic_Range +2348000000001 to +2348000000099.
 * Unanchored, so it finds a match anywhere inside a string or an object key.
 * It has no `g` or `y` flag, so `.test` keeps no `lastIndex` state and repeated
 * scans give the same answer.
 */
export const UPLOAD_PHONE_PATTERN = /\+234(?!80000000(?:0[1-9]|[1-9][0-9])\b)\d{10}\b/;

/**
 * Run_Report field names the Run_Validator (`validate.ts`) reads by name. A
 * Field_Path keeps these verbatim; every other object key becomes `*`, because
 * keys are file content too (for example the fact names under
 * `trace.goal.facts`, or `target.url`).
 */
export const KNOWN_FIELD_NAMES: ReadonlySet<string> = new Set([
  "schemaVersion",
  "persona",
  "id",
  "name",
  "phoneNumber",
  "voice",
  "languages",
  "lens",
  "evidenceKinds",
  "phoneConfig",
  "human",
  "readingWpm",
  "network",
  "latencyMs",
  "jitterMs",
  "target",
  "serviceCode",
  "mode",
  "trace",
  "goal",
  "facts",
  "steps",
  "action",
  "kind",
  "input",
  "thought",
  "record",
  "stepIndex",
  "elapsedSessionMs",
  "simulatedReadTypeMs",
  "networkMs",
  "serverMs",
  "sessionId",
  "screenText",
  "replyKind",
  "status",
  "dropped",
  "finalThought",
  "evidence",
  "summary",
  "verdicts",
  "complaint",
  "text",
  "verdict",
  "reason",
  "hauntings",
  "whispers",
  "ledgerDebits",
  "recipientAccount",
  "amountNaira",
  "goalReached",
  "ending",
  "epitaph",
  "stamp",
  "restLine",
  "line",
]);

/** One Field_Path segment: a known field name, `*`, or an array index. */
type Segment = string | number;

/** A path stored as a parent-linked list, so a deep walk never copies arrays. */
interface PathNode {
  readonly parent: PathNode | null;
  readonly segment: Segment;
}

/** A pending step of the walk: visit a value, or test a key and then visit its value. */
type Frame =
  | { readonly tag: "value"; readonly value: unknown; readonly path: PathNode | null }
  | { readonly tag: "key"; readonly key: string; readonly value: unknown; readonly parent: PathNode | null };

const joinPath = (path: PathNode | null): string => {
  const segments: Segment[] = [];
  for (let node = path; node !== null; node = node.parent) segments.push(node.segment);
  return segments.reverse().join(".");
};

const segmentFor = (key: string): string => (KNOWN_FIELD_NAMES.has(key) ? key : "*");

/**
 * Walks the parsed value depth-first in document order (object keys in
 * insertion order, each key tested before its value; array elements by index).
 * Returns the Field_Path of the first string value or object key that matches
 * UPLOAD_PHONE_PATTERN, or null. The path uses known field names verbatim,
 * array indices as numbers, and every other object key as `*`, so it carries no
 * value from the file. A match in a root string gives the empty path `""`.
 *
 * The walk uses an explicit stack instead of recursion, so very deep JSON
 * cannot overflow the call stack, and it visits each object once, so a cyclic
 * value (never produced by JSON.parse) still terminates. Pure; never throws for
 * a value produced by JSON.parse.
 */
export function scanForPhone(value: unknown): string | null {
  const seen = new Set<object>();
  const stack: Frame[] = [{ tag: "value", value, path: null }];
  for (let frame = stack.pop(); frame !== undefined; frame = stack.pop()) {
    if (frame.tag === "key") {
      const path: PathNode = { parent: frame.parent, segment: segmentFor(frame.key) };
      if (UPLOAD_PHONE_PATTERN.test(frame.key)) return joinPath(path); // key before its value
      stack.push({ tag: "value", value: frame.value, path });
      continue;
    }
    const node = frame.value;
    if (typeof node === "string") {
      if (UPLOAD_PHONE_PATTERN.test(node)) return joinPath(frame.path);
      continue;
    }
    if (node === null || typeof node !== "object" || seen.has(node)) continue;
    seen.add(node);
    // Children are pushed in reverse so the first one is popped (visited) first.
    if (Array.isArray(node)) {
      const items: readonly unknown[] = node;
      for (let i = items.length - 1; i >= 0; i -= 1) {
        stack.push({ tag: "value", value: items[i], path: { parent: frame.path, segment: i } });
      }
    } else {
      const entries = Object.entries(node);
      for (let i = entries.length - 1; i >= 0; i -= 1) {
        const entry = entries[i];
        if (entry !== undefined) {
          stack.push({ tag: "key", key: entry[0], value: entry[1], parent: frame.path });
        }
      }
    }
  }
  return null; // numbers, booleans, null and clean containers
}

const fail = (reason: string): UploadResult => ({ ok: false, reason });

function checkRunFile(text: string, size: number, limits: UploadLimits): UploadResult {
  if (size > limits.maxBytes) return fail(UPLOAD_REASON.tooLarge);
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return fail(UPLOAD_REASON.notJson); // never the JSON.parse message, which can quote the file
  }
  if (!looksLikeRun(value)) return fail(UPLOAD_REASON.notRun);
  const checked = validateRunReport(value);
  if (!checked.ok) return fail(`invalid field: ${checked.error.field ?? "run"}`);
  const path = scanForPhone(value);
  if (path !== null) return fail(`non-synthetic phone number in field: ${path}`);
  return { ok: true, report: checked.value };
}

/**
 * Checks in the fixed order size, JSON, Run_Shaped, Run_Validator,
 * Upload_Phone_Check, and returns the first failing reason, else ok(report).
 * Pure: same (text, size, limits) gives the same result, with no DOM, network,
 * clock or randomness. Never throws.
 */
export function parseRunFile(text: string, size: number, limits: UploadLimits): UploadResult {
  try {
    return checkRunFile(text, size, limits);
  } catch {
    // Defensive only. JSON.parse is caught above, looksLikeRun and
    // validateRunReport catch internally, and scanForPhone is iterative, so
    // nothing here should throw. If something unexpected does (a malformed
    // `limits` object, an out-of-memory RangeError on a huge input), report the
    // generic `not a run` so the parser never throws and never shows error text.
    return fail(UPLOAD_REASON.notRun);
  }
}
