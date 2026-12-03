import type { DraftReport, Persona, VisitTrace } from "@ghost-callers/callers";
import type { EvidenceItem, LedgerDebit } from "@ghost-callers/evidence";
import type { Verdict } from "@ghost-callers/guard";
import type { PhoneConfig } from "@ghost-callers/phone";

/** Where the run dialled. `url` is origin + path only (no userinfo, query or fragment). */
export interface RunTarget {
  readonly serviceCode: string;
  readonly url: string;
  readonly mode: "broken" | "fixed" | null;
}

export type Ending =
  | { readonly kind: "tombstone"; readonly epitaph: string }
  | { readonly kind: "exorcised"; readonly stamp: string; readonly restLine: string }
  | { readonly kind: "inconclusive"; readonly line: string };

/** The JSON report of one run. Plain JSON data: survives a JSON round trip unchanged. */
export interface RunReport {
  readonly schemaVersion: 1;
  readonly persona: Persona;
  readonly phoneConfig: PhoneConfig;
  readonly target: RunTarget;
  /** Raw trace; holds the synthetic test PIN so offline re-scoring works. */
  readonly trace: VisitTrace;
  readonly ledgerDebits: readonly LedgerDebit[] | null;
  readonly evidence: readonly EvidenceItem[];
  /** Includes the model's raw output. */
  readonly draft: DraftReport;
  readonly verdicts: readonly Verdict[];
  readonly hauntings: number;
  readonly whispers: number;
  readonly goalReached: boolean;
  readonly outcome: string;
  readonly ending: Ending;
}

export interface ReportInput {
  readonly persona: Persona;
  readonly phoneConfig: PhoneConfig;
  readonly target: RunTarget;
  readonly trace: VisitTrace;
  readonly ledgerSnapshot: { readonly debits: readonly LedgerDebit[] } | null;
  readonly evidence: readonly EvidenceItem[];
  readonly draft: DraftReport;
  readonly verdicts: readonly Verdict[];
}
