import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import { firstCodePoints } from "./json-extract.js";
import type { Repair } from "./json-extract.js";
import type { LlmErrorCode, LlmClient } from "./llm.js";
import { normalizeReport } from "./normalize-report.js";
import type { RawComplaint } from "./normalize-report.js";
import { buildReportMessages } from "./prompts.js";
import type { Persona } from "./schema.js";
import type { VisitTrace } from "./visit.js";

/** The minimum the evidence package must provide. Its real type only has to be assignable to this. */
export interface EvidenceItemLike {
  /** "E1", "E2", ... */
  readonly id: string;
  /** e.g. "over_length". */
  readonly kind: string;
  /** e.g. "balance screen 241 chars, limit 182". */
  readonly summary: string;
}

export interface ReportOptions {
  /** 0 to 2. */
  readonly temperature: number;
  /** Integer 64 to 4096. */
  readonly maxTokens: number;
  /** Integer 1 to 20. */
  readonly maxComplaints: number;
  /** Integer 40 to 600. */
  readonly maxComplaintLength: number;
  /** Integer 1 to 60. Most recent steps shown in the prompt. */
  readonly maxTraceSteps: number;
  /** Integer 200 to 20000. */
  readonly maxRawChars: number;
}

export const DEFAULT_REPORT_OPTIONS: ReportOptions = {
  temperature: 0.2,
  maxTokens: 700,
  maxComplaints: 10,
  maxComplaintLength: 300,
  maxTraceSteps: 24,
  maxRawChars: 4000,
};

const OPTION_RANGES: readonly {
  readonly name: keyof ReportOptions;
  readonly min: number;
  readonly max: number;
  readonly integer: boolean;
}[] = [
  { name: "temperature", min: 0, max: 2, integer: false },
  { name: "maxTokens", min: 64, max: 4096, integer: true },
  { name: "maxComplaints", min: 1, max: 20, integer: true },
  { name: "maxComplaintLength", min: 40, max: 600, integer: true },
  { name: "maxTraceSteps", min: 1, max: 60, integer: true },
  { name: "maxRawChars", min: 200, max: 20000, integer: true },
];

/** Merges overrides over the defaults. Returns `invalid_report_options` with `field` = the option name. */
export function resolveReportOptions(
  overrides: Partial<ReportOptions> = {},
): Result<ReportOptions, ErrorValue<"invalid_report_options">> {
  const merged: { -readonly [K in keyof ReportOptions]: number } = { ...DEFAULT_REPORT_OPTIONS };
  for (const { name, min, max, integer } of OPTION_RANGES) {
    const value: unknown = overrides[name];
    if (value === undefined) continue;
    if (
      typeof value !== "number" ||
      !Number.isFinite(value) ||
      (integer && !Number.isInteger(value)) ||
      value < min ||
      value > max
    ) {
      return err(
        errorValue(
          "invalid_report_options",
          `The option ${name} must be ${integer ? "an integer" : "a number"} from ${min} to ${max}.`,
          { field: name },
        ),
      );
    }
    merged[name] = value;
  }
  return ok({ ...merged });
}

export interface DraftReport {
  readonly personaId: string;
  readonly summary: string | null;
  readonly complaints: readonly RawComplaint[];
  readonly repairs: readonly Repair[];
  /** The model's raw reply (first maxRawChars code points), kept so the offline scorer can re-normalize. */
  readonly raw: string;
}

/**
 * Asks the model for the caller's complaints after a visit. Citations are copied as written;
 * unknown ids and wrong kinds are the guard's concern, not this function's.
 */
export async function draftReport(
  persona: Persona,
  trace: VisitTrace,
  evidenceItems: readonly EvidenceItemLike[],
  llm: LlmClient,
  options?: Partial<ReportOptions>,
): Promise<Result<DraftReport, ErrorValue<LlmErrorCode | "invalid_report_options">>> {
  const resolved = resolveReportOptions(options);
  if (!resolved.ok) return err(resolved.error);
  const opts = resolved.value;

  const messages = buildReportMessages({
    persona,
    trace,
    evidence: evidenceItems,
    maxTraceSteps: opts.maxTraceSteps,
  });
  const response = await llm.complete({
    messages,
    temperature: opts.temperature,
    maxTokens: opts.maxTokens,
  });
  if (!response.ok) return err(response.error);

  const text = response.value.text;
  const normalized = normalizeReport(text, {
    maxComplaints: opts.maxComplaints,
    maxComplaintLength: opts.maxComplaintLength,
  });
  return ok({
    personaId: persona.id,
    summary: normalized.summary,
    complaints: normalized.complaints,
    repairs: normalized.repairs,
    raw: firstCodePoints(text, opts.maxRawChars),
  });
}
