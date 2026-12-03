/**
 * Shared JSON helpers for the action and report normalizers.
 *
 * Core module: pure, total (never throws), no I/O.
 */

export type Repair =
  | "stripped_think"
  | "stripped_fence"
  | "extracted_from_prose"
  | "trailing_comma"
  | "single_quotes"
  | "unquoted_keys"
  | "python_literals"
  | "alias_key"
  | "nested_object"
  | "numeric_input"
  | "array_input"
  | "cleaned_input"
  | "regex_fallback"
  | "bare_input"
  | "missing_thought"
  | "truncated_thought";

/** Removes <think>...</think> blocks (also an unclosed trailing one) and ``` fences, keeping fence contents. */
export function stripNoise(raw: string): { readonly text: string; readonly repairs: readonly Repair[] } {
  const repairs: Repair[] = [];
  let text = typeof raw === "string" ? raw : "";

  const withoutClosed = text.replace(/<think>[\s\S]*?<\/think>/gi, "");
  const withoutThink = withoutClosed.replace(/<think>[\s\S]*$/i, "");
  if (withoutThink !== text) {
    repairs.push("stripped_think");
    text = withoutThink;
  }

  // A fence line may carry a language tag (```json); a bare ``` elsewhere is just removed.
  const withoutTaggedFences = text.replace(/```[A-Za-z0-9_-]*[ \t]*(?:\r?\n|$)/g, "\n");
  const withoutFences = withoutTaggedFences.replace(/```/g, "");
  if (withoutFences !== text) {
    repairs.push("stripped_fence");
    text = withoutFences;
  }

  return { text, repairs };
}

/** Balanced top-level {...} and [...] substrings in order of appearance. Tracks "-strings and escapes. */
export function findJsonCandidates(text: string): readonly string[] {
  const out: string[] = [];
  if (typeof text !== "string") return out;
  let depth = 0;
  let start = -1;
  let inString = false;
  let escaped = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"' && depth > 0) {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      if (depth === 0) start = i;
      depth += 1;
    } else if ((ch === "}" || ch === "]") && depth > 0) {
      depth -= 1;
      if (depth === 0) out.push(text.slice(start, i + 1));
    }
  }
  return out;
}

function tryParse(text: string): { readonly value: unknown } | undefined {
  try {
    return { value: JSON.parse(text) as unknown };
  } catch {
    return undefined;
  }
}

/** Applies `fn` to the parts of `text` outside double-quoted strings; string parts pass through untouched. */
function mapOutsideStrings(text: string, fn: (segment: string) => string): string {
  let result = "";
  let segment = "";
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '"') {
      result += fn(segment);
      segment = "";
      let j = i + 1;
      let escaped = false;
      while (j < text.length) {
        const c = text[j];
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === '"') break;
        j += 1;
      }
      result += text.slice(i, j + 1);
      i = j + 1;
    } else {
      segment += ch;
      i += 1;
    }
  }
  return result + fn(segment);
}

const PYTHON_LITERALS: Readonly<Record<string, string>> = { True: "true", False: "false", None: "null" };

/** JSON.parse, then cumulative repairs: trailing commas → single quotes (only if no `"` present) → unquoted keys → True/False/None. */
export function lenientParse(
  candidate: string,
): { readonly value: unknown; readonly repairs: readonly Repair[] } | undefined {
  try {
    if (typeof candidate !== "string") return undefined;
    const direct = tryParse(candidate);
    if (direct !== undefined) return { value: direct.value, repairs: [] };

    const repairs: Repair[] = [];
    let text = candidate;

    const steps: ReadonlyArray<{ readonly tag: Repair; readonly apply: (t: string) => string }> = [
      {
        tag: "trailing_comma",
        apply: (t) => mapOutsideStrings(t, (s) => s.replace(/,(\s*[}\]])/g, "$1")),
      },
      {
        tag: "single_quotes",
        apply: (t) => (t.includes('"') ? t : t.replace(/'/g, '"')),
      },
      {
        tag: "unquoted_keys",
        apply: (t) => mapOutsideStrings(t, (s) => s.replace(/([{,]\s*)([A-Za-z_][A-Za-z0-9_-]*)(\s*:)/g, '$1"$2"$3')),
      },
      {
        tag: "python_literals",
        apply: (t) => mapOutsideStrings(t, (s) => s.replace(/\b(True|False|None)\b/g, (m) => PYTHON_LITERALS[m] ?? m)),
      },
    ];

    for (const step of steps) {
      const next = step.apply(text);
      if (next === text) continue;
      text = next;
      repairs.push(step.tag);
      const parsed = tryParse(text);
      if (parsed !== undefined) return { value: parsed.value, repairs };
    }
    return undefined;
  } catch {
    return undefined;
  }
}

function normalizeKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Case-insensitive lookup ignoring non-alphanumerics ("Key_Press" → "keypress"); first alias present wins. */
export function lookupAlias(
  obj: Readonly<Record<string, unknown>>,
  aliases: readonly string[],
): { readonly key: string; readonly value: unknown } | undefined {
  if (!isPlainObject(obj)) return undefined;
  const keys = Object.keys(obj).map((key) => ({ key, norm: normalizeKey(key) }));
  for (const alias of aliases) {
    const wanted = normalizeKey(alias);
    const hit = keys.find((k) => k.norm === wanted);
    if (hit !== undefined) return { key: hit.key, value: obj[hit.key] };
  }
  return undefined;
}

export function isPlainObject(value: unknown): value is Readonly<Record<string, unknown>> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto: unknown = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

/** The first `n` Unicode code points of `text` (whole text when shorter; empty for n <= 0). */
export function firstCodePoints(text: string, n: number): string {
  if (typeof text !== "string" || !(n >= 1)) return "";
  const limit = Math.floor(n);
  let count = 0;
  let end = 0;
  for (const cp of text) {
    if (count === limit) break;
    end += cp.length;
    count += 1;
  }
  return text.slice(0, end);
}
