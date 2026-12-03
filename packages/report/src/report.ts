import { buildEnding } from "./endings.js";
import type { ReportInput, RunReport, RunTarget } from "./types.js";

const MAX_DEPTH = 64;

/**
 * Deep-copies a value as plain JSON data: `undefined` object members and
 * functions are omitted, non-finite numbers become null, and anything past
 * MAX_DEPTH (a cycle) becomes null. Total: never throws.
 */
function toJson(value: unknown, depth = 0): unknown {
  if (value === null) return null;
  switch (typeof value) {
    case "string":
    case "boolean":
      return value;
    case "number":
      return Number.isFinite(value) ? value : null;
    case "object": {
      if (depth >= MAX_DEPTH) return null;
      if (Array.isArray(value)) {
        return value.map((item: unknown) => {
          const copy = toJson(item, depth + 1);
          return copy === undefined ? null : copy;
        });
      }
      const out: Record<string, unknown> = {};
      for (const [key, member] of Object.entries(value)) {
        const copy = toJson(member, depth + 1);
        if (copy !== undefined) out[key] = copy;
      }
      return out;
    }
    default:
      // undefined, function, symbol, bigint
      return undefined;
  }
}

function clone<T>(value: T): T {
  return toJson(value) as T;
}

/** Origin + path only: drops userinfo, query and fragment of the callback URL. */
function safeUrl(url: string): string {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`;
  } catch {
    const cut = url.search(/[?#]/);
    const head = cut === -1 ? url : url.slice(0, cut);
    return head.replace(/\/\/[^/@]*@/, "//");
  }
}

function cloneTarget(target: RunTarget): RunTarget {
  return { serviceCode: target.serviceCode, url: safeUrl(target.url), mode: target.mode };
}

/** Builds the JSON report of one run (Requirement 11). Pure: no clock, randomness or I/O. */
export function buildReport(input: ReportInput): RunReport {
  const { persona, trace, verdicts } = input;
  return {
    schemaVersion: 1,
    persona: clone(persona),
    phoneConfig: clone(input.phoneConfig),
    target: cloneTarget(input.target),
    trace: clone(trace),
    ledgerDebits: input.ledgerSnapshot === null ? null : clone(input.ledgerSnapshot.debits),
    evidence: clone(input.evidence),
    draft: clone(input.draft),
    verdicts: clone(verdicts),
    hauntings: verdicts.filter((v) => v.verdict === "haunting").length,
    whispers: verdicts.filter((v) => v.verdict === "whisper").length,
    goalReached: trace.goalReached,
    outcome: trace.outcome,
    ending: clone(buildEnding(persona, trace, verdicts)),
  };
}
