/**
 * Report normalizer: turns a model's free-form report reply into Raw_Complaints.
 *
 * Core module: pure, total (never throws, never errs), no I/O.
 * Citations are copied from what the model wrote and never added or dropped here.
 */

import { findJsonCandidates, firstCodePoints, isPlainObject, lenientParse, lookupAlias, stripNoise } from "./json-extract.js";
import type { Repair } from "./json-extract.js";

export interface RawComplaint {
  /** "C1", "C2", ... in order. */
  readonly id: string;
  /** The complaint in the caller's voice, trimmed, at most maxComplaintLength code points. */
  readonly text: string;
  /** What the model said it's about, lowercased and trimmed; null if it named nothing. Not checked here. */
  readonly kind: string | null;
  /** Evidence ids exactly as the model wrote them (uppercased, deduplicated, first-seen order). Not checked here. */
  readonly cites: readonly string[];
}

export interface NormalizedReport {
  readonly summary: string | null;
  readonly complaints: readonly RawComplaint[];
  readonly repairs: readonly Repair[];
}

export interface ReportNormalizeLimits {
  readonly maxComplaints: number;
  readonly maxComplaintLength: number;
}

const COMPLAINT_ALIASES = ["complaints", "issues", "problems", "hauntings", "findings", "items"] as const;
const TEXT_ALIASES = ["text", "complaint", "description", "message", "issue", "detail", "details"] as const;
const KIND_ALIASES = ["kind", "type", "category", "evidencekind"] as const;
const CITES_ALIASES = ["cites", "cite", "evidence", "evidenceids", "ids", "citations", "refs", "references"] as const;
const SUMMARY_ALIASES = ["summary", "overall", "verdict"] as const;

type Obj = Readonly<Record<string, unknown>>;

/** Evidence_Id_Tokens in `text`, canonical `E<digits>`, in order of appearance (may repeat). */
function idsIn(text: string): string[] {
  const out: string[] = [];
  for (const match of text.matchAll(/\bE\s?-?\s?(\d{1,4})\b/gi)) {
    out.push(`E${match[1] ?? ""}`);
  }
  return out;
}

function dedupe(ids: readonly string[]): string[] {
  return [...new Set(ids)];
}

function normalizeName(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** The first string value found under any alias, in alias order. Notes an alias_key repair for a non-canonical key. */
function stringByAlias(obj: Obj, aliases: readonly string[], repairs: Repair[]): string | undefined {
  for (const alias of aliases) {
    const hit = lookupAlias(obj, [alias]);
    if (hit !== undefined && typeof hit.value === "string") {
      if (hit.key !== aliases[0]) repairs.push("alias_key");
      return hit.value;
    }
  }
  return undefined;
}

function citesFromValue(value: unknown): string[] {
  if (typeof value === "string") return idsIn(value);
  if (Array.isArray(value)) {
    const out: string[] = [];
    for (const item of value) if (typeof item === "string") out.push(...idsIn(item));
    return out;
  }
  return [];
}

function cut(text: string, max: number): string {
  return firstCodePoints(text.trim(), max).trim();
}

function fromObject(item: Obj, max: number, repairs: Repair[]): Omit<RawComplaint, "id"> | undefined {
  const fullText = stringByAlias(item, TEXT_ALIASES, repairs)?.trim() ?? "";
  const text = cut(fullText, max);
  if (text === "") return undefined;

  const kindRaw = stringByAlias(item, KIND_ALIASES, repairs)?.trim().toLowerCase();
  const kind = kindRaw === undefined || kindRaw === "" ? null : kindRaw;

  let citeValue: unknown;
  for (const alias of CITES_ALIASES) {
    const hit = lookupAlias(item, [alias]);
    if (hit !== undefined && (typeof hit.value === "string" || Array.isArray(hit.value))) {
      if (normalizeName(hit.key) !== "cites") repairs.push("alias_key");
      citeValue = hit.value;
      break;
    }
  }
  // Ids come from the cites value, then from the uncut text, so a cut never drops a written id.
  const cites = dedupe([...citesFromValue(citeValue), ...idsIn(fullText)]);
  return { text, kind, cites };
}

interface Parsed {
  readonly items: readonly unknown[];
  readonly summary: string | null;
  readonly repairs: Repair[];
}

function pickJson(text: string): Parsed | undefined {
  for (const candidate of findJsonCandidates(text)) {
    const parsed = lenientParse(candidate);
    if (parsed === undefined) continue;
    const repairs: Repair[] = [...parsed.repairs];
    const value = parsed.value;
    if (Array.isArray(value)) {
      if (value.length > 0 && value.every(isPlainObject)) return { items: value, summary: null, repairs };
      continue;
    }
    if (!isPlainObject(value)) continue;
    for (const alias of COMPLAINT_ALIASES) {
      const hit = lookupAlias(value, [alias]);
      if (hit === undefined || !Array.isArray(hit.value)) continue;
      if (hit.key !== COMPLAINT_ALIASES[0]) repairs.push("alias_key");
      const summaryRaw = stringByAlias(value, SUMMARY_ALIASES, repairs)?.trim();
      return { items: hit.value, summary: summaryRaw === undefined || summaryRaw === "" ? null : summaryRaw, repairs };
    }
  }
  return undefined;
}

function fallbackComplaints(text: string, max: number): Array<Omit<RawComplaint, "id">> {
  const out: Array<Omit<RawComplaint, "id">> = [];
  for (const line of text.split(/\r?\n/)) {
    const match = /^\s*(?:[-*\u2022]|\d+[.)])\s+(.+)$/.exec(line);
    const body = match?.[1];
    if (body === undefined) continue;
    const full = body.trim();
    const shown = cut(full, max);
    if (shown === "") continue;
    const explicit = /\bkind\s*[:=]\s*["'`]?([A-Za-z][A-Za-z_]*)/i.exec(full)?.[1];
    const snake = /\b[a-z]+(?:_[a-z]+)+\b/.exec(full)?.[0];
    const kindRaw = explicit ?? snake;
    out.push({ text: shown, kind: kindRaw === undefined ? null : kindRaw.toLowerCase(), cites: dedupe(idsIn(full)) });
  }
  return out;
}

function dedupeRepairs(repairs: readonly Repair[]): Repair[] {
  return [...new Set(repairs)];
}

/** Total: never throws, never errs. An unreadable reply gives zero complaints and the repair "regex_fallback". */
export function normalizeReport(raw: string, limits: ReportNormalizeLimits): NormalizedReport {
  try {
    const maxComplaints = Math.max(0, Math.floor(limits.maxComplaints));
    const maxLength = Math.max(0, Math.floor(limits.maxComplaintLength));
    const noise = stripNoise(raw);
    const repairs: Repair[] = [...noise.repairs];

    const json = pickJson(noise.text);
    let summary: string | null = null;
    let drafts: Array<Omit<RawComplaint, "id">>;
    if (json !== undefined) {
      repairs.push(...json.repairs);
      summary = json.summary;
      drafts = [];
      for (const item of json.items) {
        if (drafts.length >= maxComplaints) break;
        if (!isPlainObject(item)) continue;
        const draft = fromObject(item, maxLength, repairs);
        if (draft !== undefined) drafts.push(draft);
      }
    } else {
      repairs.push("regex_fallback");
      drafts = fallbackComplaints(noise.text, maxLength).slice(0, maxComplaints);
    }

    // Provenance: JSON escapes (e.g. "\u0045 3") can decode to an id the model never wrote as a token.
    const written = new Set(idsIn(raw));
    return {
      summary,
      complaints: drafts.map((draft, index) => ({
        id: `C${index + 1}`,
        ...draft,
        cites: draft.cites.filter((id) => written.has(id)),
      })),
      repairs: dedupeRepairs(repairs),
    };
  } catch {
    return { summary: null, complaints: [], repairs: ["regex_fallback"] };
  }
}
