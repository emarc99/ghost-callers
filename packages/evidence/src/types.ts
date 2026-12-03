import type { Encoding } from "@ghost-callers/protocol";
import type { EvidenceKind } from "./kinds.js";

/**
 * One synthetic debit, shaped so the bank's `Debit` is assignable to it
 * without importing the bank (extra fields such as `atMs` are ignored).
 */
export interface LedgerDebit {
  readonly id: string;
  readonly phoneNumber: string;
  readonly recipientAccount: string;
  readonly amountNaira: number;
  readonly sessionId: string;
}

/** The bank's `LedgerState` for one mode is assignable to this (extra fields ignored). */
export interface LedgerSnapshot {
  readonly debits: readonly LedgerDebit[];
}

interface EvidenceBase {
  /** `E1`, `E2`, ... unique within a run. */
  readonly id: string;
  readonly kind: EvidenceKind;
  /** The Anchor_Step: index of the step record the finding is anchored at. */
  readonly stepIndex: number;
  readonly sessionId: string;
  /** Fixed text filled with step-record values, PIN-masked. */
  readonly summary: string;
}

export type EvidenceItem =
  | (EvidenceBase & {
      readonly kind: "over_length";
      readonly length: number;
      readonly limit: number;
      readonly encoding: Encoding;
    })
  | (EvidenceBase & { readonly kind: "no_way_back" })
  | (EvidenceBase & { readonly kind: "slow_reply"; readonly serverMs: number })
  | (EvidenceBase & { readonly kind: "session_timeout"; readonly elapsedSessionMs: number })
  | (EvidenceBase & { readonly kind: "deep_menu"; readonly depth: number; readonly tolerance: number })
  | (EvidenceBase & { readonly kind: "input_kills_session"; readonly previousStepIndex: number })
  | (EvidenceBase & {
      readonly kind: "unclear_confirmation";
      readonly amountShown: boolean;
      readonly recipientShown: boolean;
    })
  | (EvidenceBase & { readonly kind: "pin_exposed" })
  | (EvidenceBase & { readonly kind: "double_charge"; readonly debits: readonly LedgerDebit[] })
  | (EvidenceBase & { readonly kind: "goal_not_completed"; readonly outcome: string });
