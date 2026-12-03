/**
 * Action normalizer: turns a small model's drifting reply into a typed keypad action.
 *
 * Core module: pure, total (never throws), no I/O.
 */

import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import {
  findJsonCandidates,
  firstCodePoints,
  isPlainObject,
  lenientParse,
  lookupAlias,
  stripNoise,
} from "./json-extract.js";
import type { Repair } from "./json-extract.js";

export type CallerAction =
  | { readonly kind: "input"; readonly input: string; readonly thought: string | null }
  | { readonly kind: "hang_up"; readonly thought: string | null };

export interface NormalizeLimits {
  /** Default 20. */
  readonly maxInputLength: number;
  /** Default 200 (code points). */
  readonly maxThoughtLength: number;
}

export type NormalizeErrorCode =
  | "empty_response"
  | "no_action"
  | "input_not_keypad"
  | "input_contains_delimiter"
  | "input_too_long";

export interface NormalizedAction {
  readonly action: CallerAction;
  readonly repairs: readonly Repair[];
}

export const INPUT_ALIASES: readonly string[] = [
  "input",
  "key",
  "keys",
  "keypress",
  "press",
  "choice",
  "option",
  "selection",
  "select",
  "answer",
  "digit",
  "digits",
  "number",
  "reply",
  "entry",
  "value",
];

export const THOUGHT_ALIASES: readonly string[] = [
  "thought",
  "thoughts",
  "think",
  "thinking",
  "reason",
  "reasoning",
  "rationale",
  "comment",
  "note",
  "monologue",
  "feeling",
  "say",
];

export const NEST_KEYS: readonly string[] = ["action", "response", "result", "output", "decision", "next"];

type Obj = Readonly<Record<string, unknown>>;
type NormErr = ErrorValue<NormalizeErrorCode>;

const HANG_UP = "hang_up" as const;
const HANG_UP_WORDS: readonly string[] = ["hangup", "giveup", "quit", "stop", "endcall"];

const fail = (code: NormalizeErrorCode, message: string): NormErr => errorValue(code, message);

function stripWrapping(value: string): string {
  return value.trim().replace(/^["'`]+/, "").replace(/["'`]+$/, "").trim();
}

function isHangUpWord(value: string): boolean {
  return HANG_UP_WORDS.includes(value.toLowerCase().replace(/[^a-z0-9]/g, ""));
}

interface Cleaned {
  readonly value: string;
  readonly repairs: readonly Repair[];
}

function cleanInput(value: unknown, limits: NormalizeLimits): Result<Cleaned, NormErr> {
  const repairs: Repair[] = [];
  let current: unknown = value;

  if (Array.isArray(current)) {
    current = current[0];
    repairs.push("array_input");
  }
  if (typeof current === "number") {
    if (!Number.isSafeInteger(current) || current < 0) {
      return err(fail("input_not_keypad", "The input was not made of keypad digits."));
    }
    current = String(current);
    repairs.push("numeric_input");
  }
  if (typeof current !== "string") {
    return err(fail("input_not_keypad", "The input was not made of keypad digits."));
  }

  const original = current.trim();
  const unwrapped = stripWrapping(current);
  if (unwrapped !== "" && isHangUpWord(unwrapped)) {
    return ok({ value: HANG_UP, repairs });
  }

  const cleaned = unwrapped
    .replace(/\s+/g, "")
    .replace(/,/g, "")
    .replace(/^(?:ngn|₦)/i, "");
  if (cleaned !== original) repairs.push("cleaned_input");

  if (cleaned === "") return err(fail("no_action", "The reply named no key to press."));
  if (cleaned.includes("*")) {
    return err(fail("input_contains_delimiter", "The input contained the * key, which a caller cannot send."));
  }
  if (!/^[0-9#]+$/.test(cleaned)) {
    return err(fail("input_not_keypad", "The input was not made of keypad digits."));
  }
  if (cleaned.length > limits.maxInputLength) {
    return err(fail("input_too_long", "The input was longer than the allowed length."));
  }
  return ok({ value: cleaned, repairs });
}

function makeAction(
  input: string,
  thought: unknown,
  limits: NormalizeLimits,
): { readonly action: CallerAction; readonly repairs: readonly Repair[] } {
  const repairs: Repair[] = [];
  let text: string | null = null;
  if (typeof thought === "string") {
    const collapsed = thought.replace(/\s+/g, " ").trim();
    if (collapsed !== "") {
      const cut = firstCodePoints(collapsed, limits.maxThoughtLength);
      if (cut.length < collapsed.length) repairs.push("truncated_thought");
      const trimmed = cut.trim();
      text = trimmed === "" ? null : trimmed;
    }
  }
  if (text === null) repairs.push("missing_thought");
  const action: CallerAction =
    input === HANG_UP ? { kind: "hang_up", thought: text } : { kind: "input", input, thought: text };
  return { action, repairs };
}

type Found =
  | { readonly kind: "action"; readonly action: CallerAction; readonly repairs: readonly Repair[] }
  | { readonly kind: "bad_input"; readonly error: NormErr }
  | { readonly kind: "none" };

function actionFromObject(obj: Obj, limits: NormalizeLimits, outerThought: unknown, nested: boolean): Found {
  const thoughtHit = lookupAlias(obj, THOUGHT_ALIASES);
  const thought = thoughtHit !== undefined ? thoughtHit.value : outerThought;
  const inputHit = lookupAlias(obj, INPUT_ALIASES);

  if (inputHit !== undefined) {
    const cleaned = cleanInput(inputHit.value, limits);
    if (!cleaned.ok) return { kind: "bad_input", error: cleaned.error };
    const repairs: Repair[] = [];
    if (nested) repairs.push("nested_object");
    if (inputHit.key !== "input") repairs.push("alias_key");
    if (thoughtHit !== undefined && thoughtHit.key !== "thought") repairs.push("alias_key");
    repairs.push(...cleaned.value.repairs);
    const made = makeAction(cleaned.value.value, thought, limits);
    return { kind: "action", action: made.action, repairs: [...repairs, ...made.repairs] };
  }

  if (!nested) {
    let firstBad: NormErr | undefined;
    for (const key of NEST_KEYS) {
      const hit = lookupAlias(obj, [key]);
      if (hit === undefined) continue;
      if (isPlainObject(hit.value)) {
        const found = actionFromObject(hit.value, limits, thought, true);
        if (found.kind === "action") return found;
        if (found.kind === "bad_input") firstBad ??= found.error;
      } else if (typeof hit.value === "string" && isHangUpWord(stripWrapping(hit.value))) {
        const made = makeAction(HANG_UP, thought, limits);
        return { kind: "action", action: made.action, repairs: ["alias_key", ...made.repairs] };
      }
    }
    if (firstBad !== undefined) return { kind: "bad_input", error: firstBad };
  }
  return { kind: "none" };
}

function escapeRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function findField(text: string, aliases: readonly string[], toEndOfLine: boolean): string | undefined {
  for (const alias of aliases) {
    const bare = toEndOfLine ? "([^\\n]*)" : "([^\\s,}\\n]+)";
    const re = new RegExp(
      `(?:^|[^A-Za-z0-9])["'\`]?${escapeRegex(alias)}["'\`]?\\s*[:=]\\s*(?:"([^"]*)"|'([^']*)'|\`([^\`]*)\`|${bare})`,
      "i",
    );
    const m = re.exec(text);
    if (m === null) continue;
    const quoted = m[1] ?? m[2] ?? m[3];
    let value = quoted ?? m[4];
    if (value === undefined) continue;
    if (quoted === undefined) {
      value = value.trim();
      if (!toEndOfLine && value.startsWith("[")) {
        value = (value.replace(/^\[/, "").split(",")[0] ?? "").replace(/\]$/, "");
      }
      if (toEndOfLine) value = value.replace(/[,}]+$/, "");
    }
    return value;
  }
  return undefined;
}

function proseInput(text: string): { readonly value: string; readonly tag: Repair } | undefined {
  const press = /\bpress(?:es|ing)?\s+["'`]?([0-9#*]+)/i.exec(text);
  if (press?.[1] !== undefined) return { value: press[1], tag: "regex_fallback" };
  const bare = stripWrapping(text);
  if (/^[0-9#*]+$/.test(bare) || (bare !== "" && isHangUpWord(bare))) {
    return { value: bare, tag: "bare_input" };
  }
  return undefined;
}

/** Total: returns a result for every string and never throws. */
export function normalizeAction(raw: string, limits: NormalizeLimits): Result<NormalizedAction, NormErr> {
  try {
    const { text, repairs } = stripNoise(raw);
    if (text.trim() === "") return err(fail("empty_response", "The reply was empty."));
    const tags: Repair[] = [...repairs];
    let firstBadInput: NormErr | undefined;

    const candidates = findJsonCandidates(text);
    if (candidates.length > 0 && candidates[0] !== text.trim()) tags.push("extracted_from_prose");
    for (const candidate of candidates) {
      const parsed = lenientParse(candidate);
      if (parsed === undefined || !isPlainObject(parsed.value)) continue;
      const found = actionFromObject(parsed.value, limits, undefined, false);
      if (found.kind === "action") {
        return ok({ action: found.action, repairs: [...tags, ...parsed.repairs, ...found.repairs] });
      }
      if (found.kind === "bad_input") firstBadInput ??= found.error;
    }

    const inputField = findField(text, INPUT_ALIASES, false);
    if (inputField !== undefined) {
      const cleaned = cleanInput(inputField, limits);
      if (cleaned.ok) {
        const made = makeAction(cleaned.value.value, findField(text, THOUGHT_ALIASES, true), limits);
        return ok({
          action: made.action,
          repairs: [...tags, "regex_fallback", ...cleaned.value.repairs, ...made.repairs],
        });
      }
      firstBadInput ??= cleaned.error;
    }

    const prose = proseInput(text);
    if (prose !== undefined) {
      const cleaned = cleanInput(prose.value, limits);
      if (cleaned.ok) {
        const made = makeAction(cleaned.value.value, null, limits);
        return ok({
          action: made.action,
          repairs: [...tags, prose.tag, ...cleaned.value.repairs, ...made.repairs],
        });
      }
      firstBadInput ??= cleaned.error;
    }

    return err(firstBadInput ?? fail("no_action", "The reply named no key to press."));
  } catch {
    return err(fail("no_action", "The reply named no key to press."));
  }
}
