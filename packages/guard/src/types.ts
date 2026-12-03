import type { EvidenceItem } from "@ghost-callers/evidence";

/** Structural; the callers package's RawComplaint is assignable to this. */
export interface Complaint {
  readonly id: string;
  readonly text: string;
  readonly kind: string | null;
  readonly cites: readonly string[];
}

export type Rule = 1 | 2 | 3 | 4 | 5;

export interface Haunting {
  readonly complaint: Complaint;
  readonly verdict: "haunting";
  readonly rule: 5;
  /** Matching items in cite order, taken unchanged from the evidence list. */
  readonly evidence: readonly EvidenceItem[];
}

export interface Whisper {
  readonly complaint: Complaint;
  readonly verdict: "whisper";
  readonly rule: 1 | 2 | 3 | 4;
  readonly reason: string;
}

export type Verdict = Haunting | Whisper;
