// Engine data types. Plain JSON-safe values only, so the ledger can cross the
// HTTP test route and live in React state.

import type { ProtocolConfig, UssdReply } from "@ghost-callers/protocol";

export type BankMode = "broken" | "fixed";

export type ScreenId =
  | "main"
  | "balance"
  | "offers"
  | "select_bank"
  | "select_branch"
  | "account_type" // broken mode only
  | "recipient"
  | "amount"
  | "confirm" // fixed mode only
  | "pin"
  | "end";

export interface BankConfig extends ProtocolConfig {
  readonly slowDelayMs: number; // default 11000
  readonly fastDelayMs: number; // default 0, 0..1000
  readonly duplicateWindowMs: number; // default 600000
  readonly startingBalanceNaira: number; // default 50000
}
export type BankConfigOverrides = Partial<BankConfig>;

export interface CallerAccount {
  readonly accountNumber: string; // "0000001001" .. "0000001099"
  readonly balanceNaira: number;
}

export interface Payee {
  readonly accountNumber: string; // "0000000001" .. "0000000003"
  readonly name: string; // invented, uppercase, GSM-7
}

export interface Debit {
  readonly id: string; // "D1", "D2", ... unique within one ledger
  readonly phoneNumber: string; // synthetic MSISDN
  readonly recipientAccount: string;
  readonly amountNaira: number; // whole naira
  readonly atMs: number; // nowMs of the completing step
  readonly sessionId: string;
}

export interface LedgerState {
  readonly callers: Readonly<Record<string, CallerAccount>>; // keyed by phoneNumber
  readonly payees: readonly Payee[];
  readonly debits: readonly Debit[]; // also the idempotency record in fixed mode
}

export interface StepInput {
  readonly mode: BankMode;
  readonly config: BankConfig;
  readonly phoneNumber: string;
  readonly sessionId: string;
  readonly text: string;
  readonly nowMs: number;
  readonly ledger: LedgerState;
}

export interface StepResult {
  readonly reply: UssdReply;
  readonly screenId: ScreenId;
  readonly serverDelayMs: number;
  readonly ledger: LedgerState; // same object as input.ledger when nothing changed
}

export type PlantedBugKind =
  | "over_length"
  | "deep_menu"
  | "no_way_back"
  | "input_kills_session"
  | "slow_reply"
  | "unclear_confirmation"
  | "pin_exposed"
  | "double_charge";

export interface PlantedBug {
  readonly id: number;
  readonly kind: PlantedBugKind;
  readonly summary: string;
}
