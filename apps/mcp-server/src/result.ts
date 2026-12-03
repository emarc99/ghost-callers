import type { ErrorValue } from "@ghost-callers/protocol";
import { formatBugReceiptMarkdown } from "@ghost-callers/report";
import type { Ending, RunReport, RunTarget } from "@ghost-callers/report";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

export const textResult = (text: string): CallToolResult => ({
  content: [{ type: "text", text }],
  isError: false,
});

export const jsonResult = (value: unknown): CallToolResult =>
  textResult(JSON.stringify(value, null, 2));

export const errorResult = (code: string, message: string, field?: string): CallToolResult => ({
  content: [
    {
      type: "text",
      text: `${code}: ${message}${field !== undefined ? ` (${field})` : ""}`,
    },
  ],
  isError: true,
});

export const fromErrorValue = (error: ErrorValue): CallToolResult =>
  errorResult(error.code, error.message, error.field);

export interface HauntSummary {
  readonly personaId: string;
  readonly target: RunTarget;
  readonly outcome: string;
  readonly goalReached: boolean;
  readonly hauntings: number;
  readonly whispers: number;
  readonly ending: Ending;
  readonly ledgerMeasured: boolean;
  readonly saved: "not_requested" | "saved" | "failed";
  readonly hauntingDetails: readonly {
    readonly kind: string | null;
    readonly text: string;
    readonly evidence: readonly { readonly id: string; readonly kind: string; readonly summary: string }[];
    readonly receipt: string;
  }[];
  readonly whisperDetails: readonly {
    readonly kind: string | null;
    readonly text: string;
    readonly reason: string;
  }[];
}

export const buildHauntSummary = (
  report: RunReport,
  extra: { readonly ledgerMeasured: boolean; readonly saved: HauntSummary["saved"] },
): HauntSummary => ({
  personaId: report.persona.id,
  target: report.target,
  outcome: report.outcome,
  goalReached: report.goalReached,
  hauntings: report.hauntings,
  whispers: report.whispers,
  ending: report.ending,
  ledgerMeasured: extra.ledgerMeasured,
  saved: extra.saved,
  hauntingDetails: report.verdicts.flatMap((v) =>
    v.verdict === "haunting"
      ? [
          {
            kind: v.complaint.kind,
            text: v.complaint.text,
            evidence: v.evidence.map((e) => ({ id: e.id, kind: e.kind, summary: e.summary })),
            receipt: formatBugReceiptMarkdown(v, report.trace),
          },
        ]
      : [],
  ),
  whisperDetails: report.verdicts.flatMap((v) =>
    v.verdict === "whisper" ? [{ kind: v.complaint.kind, text: v.complaint.text, reason: v.reason }] : [],
  ),
});