// Fixtures for the report tests. Test-only: never imported by runtime source and
// never exported from index.ts. Screen texts are copied from
// apps/haunted-bank/src/engine/screens.ts because packages never import apps.
// Every value is synthetic: ADA OKAFOR, account 0000000001, PIN 1234, NGN 5,000.

import { personaPhoneConfig } from "@ghost-callers/callers";
import type {
  DraftReport,
  Goal,
  Persona,
  RawComplaint,
  TraceStep,
  VisitOutcome,
  VisitTrace,
} from "@ghost-callers/callers";
import { collectEvidence } from "@ghost-callers/evidence";
import type { LedgerDebit } from "@ghost-callers/evidence";
import { applyGuard } from "@ghost-callers/guard";
import type { SessionStatus, StepRecord } from "@ghost-callers/phone";
import { detectWayBack, measureScreen } from "@ghost-callers/protocol";
import type { ReplyKind } from "@ghost-callers/protocol";
import type { ReportInput, RunTarget } from "../types.js";

export const PHONE_NUMBER = "+2348000000010";
export const PIN = "1234";
export const SESSION_ID = "sid-1-0";

export const MAIN = "Welcome to *919# Bank\n1. Check balance\n2. Send money\n0. Exit";
export const SELECT_BANK = "Select bank\n1. First Demo Bank\n2. Second Demo Bank\n3. Third Demo Bank";
export const SELECT_BRANCH = "Select branch\n1. Lagos Main\n2. Abuja Central\n3. Kano Market\n0. Back";
export const ACCOUNT_TYPE = "Select account type\n1. Savings\n2. Current\n0. Back";
export const RECIPIENT = "Enter recipient account number (10 digits)\n0. Back";
export const AMOUNT = "Enter amount in naira\n0. Back";
export const CONFIRM = "Send NGN 5,000 to ADA OKAFOR?\n1. Yes\n2. No\n0. Back";
export const PIN_PROMPT = "Enter your 4-digit PIN\n0. Back";
export const SUCCESS_WITH_PIN = "Sent NGN 5,000 to ADA OKAFOR with PIN 1234. Thank you.";
export const SUCCESS = "Sent NGN 5,000 to ADA OKAFOR. Thank you.";

const ALL_KINDS = [
  "over_length",
  "slow_reply",
  "session_timeout",
  "deep_menu",
  "no_way_back",
  "input_kills_session",
  "unclear_confirmation",
  "pin_exposed",
  "double_charge",
  "goal_not_completed",
];

export const GOAL: Goal = {
  id: "send-5000",
  instruction: "Send ₦5,000 to ADA OKAFOR, account 0000000001.",
  facts: { recipientAccount: "0000000001", recipientName: "ADA OKAFOR", amount: "5000", pin: PIN },
  successText: "Sent NGN 5,000",
};

export function persona(name = "Mama Ngozi"): Persona {
  return {
    schemaVersion: 1,
    id: "test-caller",
    name,
    role: "Synthetic caller for report tests",
    phoneNumber: PHONE_NUMBER,
    voice: {
      languages: ["en"],
      register: "Plain English",
      examples: ["I will press 2 to send money."],
      onRedial: "The call was cut off. I will dial again.",
    },
    body: { network: "3G-Urban", human: { readingWpm: 120, keypressSeconds: 1.2 } },
    lens: { evidenceKinds: ALL_KINDS, menuDepthTolerance: 4 },
    behaviour: { redialOn: [], maxRedials: 0 },
    goal: GOAL,
  };
}

export interface Spec {
  readonly input?: string;
  readonly screenText: string;
  readonly replyKind: ReplyKind | null;
  readonly status?: SessionStatus;
}

function statusFor(kind: ReplyKind | null): SessionStatus {
  return kind === "CON" ? "open" : kind === "END" ? "ended" : "dropped";
}

/** Builds step records the way the phone would, 4.8 s per step. */
export function records(specs: readonly Spec[]): StepRecord[] {
  return specs.map((spec, index) => ({
    stepIndex: index,
    sessionId: SESSION_ID,
    input: spec.input ?? "",
    screenText: spec.screenText,
    replyKind: spec.replyKind,
    screen: measureScreen(spec.screenText),
    serverMs: 0,
    networkMs: 800,
    simulatedReadTypeMs: 4000,
    elapsedSessionMs: 4800 * (index + 1),
    replyLate: false,
    dropped: false,
    wayBack: detectWayBack(spec.screenText),
    menuDepth: index + 1,
    redialCount: 0,
    status: spec.status ?? statusFor(spec.replyKind),
  }));
}

const con = (input: string, screenText: string): Spec => ({ input, screenText, replyKind: "CON" });

export function trace(
  recs: readonly StepRecord[],
  outcome: VisitOutcome,
  goal: Goal = GOAL,
): VisitTrace {
  const steps: TraceStep[] = recs.map((record, index) =>
    index === 0
      ? { action: { kind: "dial" }, thought: null, decision: null, record }
      : {
          action: { kind: "input", input: record.input },
          thought: "I will press the next key.",
          decision: { llmCalls: 1, repairs: [] },
          record,
        },
  );
  return {
    personaId: "test-caller",
    goal,
    seed: 1,
    serviceCode: "*919#",
    phoneNumber: PHONE_NUMBER,
    steps,
    outcome,
    goalReached: outcome === "goal_reached",
    redials: 0,
    llmCalls: steps.length - 1,
    finalThought: null,
    decisionFailures: [],
  };
}

/** Broken-mode send money, success screen echoes the PIN. Goal reached. */
export function brokenSuccessTrace(): VisitTrace {
  return trace(
    records([
      { screenText: MAIN, replyKind: "CON" },
      con("2", SELECT_BANK),
      con("1", SELECT_BRANCH),
      con("1", ACCOUNT_TYPE),
      con("1", RECIPIENT),
      con("0000000001", AMOUNT),
      con("5000", PIN_PROMPT),
      { input: PIN, screenText: SUCCESS_WITH_PIN, replyKind: "END" },
    ]),
    "goal_reached",
  );
}

/** Mama Ngozi's visit: the session expires on the PIN prompt (empty expired screen). */
export function pinTimeoutTrace(): VisitTrace {
  return trace(
    records([
      { screenText: MAIN, replyKind: "CON" },
      con("2", RECIPIENT),
      con("0000000001", AMOUNT),
      con("5000", CONFIRM),
      con("1", PIN_PROMPT),
      { input: PIN, screenText: "", replyKind: null, status: "expired" },
    ]),
    "expired",
  );
}

/** Fixed-mode send money; the goal is reached and no measurement fires. */
export function fixedSuccessTrace(): VisitTrace {
  return trace(
    records([
      { screenText: MAIN, replyKind: "CON" },
      con("2", RECIPIENT),
      con("0000000001", AMOUNT),
      con("5000", CONFIRM),
      con("1", PIN_PROMPT),
      { input: PIN, screenText: SUCCESS, replyKind: "END" },
    ]),
    "goal_reached",
  );
}

export const TARGET: RunTarget = {
  serviceCode: "*919#",
  url: "http://localhost:8787/ussd",
  mode: "broken",
};

export function draft(complaints: readonly RawComplaint[]): DraftReport {
  return {
    personaId: "test-caller",
    summary: "A stub summary.",
    complaints,
    repairs: [],
    raw: '{"complaints":[]}',
  };
}

export function debit(id: string, sessionId = SESSION_ID): LedgerDebit {
  return {
    id,
    phoneNumber: PHONE_NUMBER,
    recipientAccount: "0000000001",
    amountNaira: 5000,
    sessionId,
  };
}

/**
 * Runs the real collectEvidence and applyGuard over the trace and wraps the
 * result as a ReportInput. `complaints` may be a function of the evidence so a
 * test can cite the ids the collector assigned.
 */
export function reportInput(
  trace: VisitTrace,
  complaints: readonly RawComplaint[] | ((kindId: (kind: string) => string) => readonly RawComplaint[]),
  options: { readonly ledgerDebits?: readonly LedgerDebit[]; readonly persona?: Persona } = {},
): ReportInput {
  const who = options.persona ?? persona();
  const ledgerSnapshot = options.ledgerDebits === undefined ? null : { debits: options.ledgerDebits };
  const evidence = collectEvidence(trace, who, ledgerSnapshot ?? undefined);
  const kindId = (kind: string): string => {
    const found = evidence.find((item) => item.kind === kind);
    if (found === undefined) throw new Error(`fixture has no ${kind} evidence`);
    return found.id;
  };
  const list = typeof complaints === "function" ? complaints(kindId) : complaints;
  const verdicts = applyGuard(list, evidence);
  return {
    persona: who,
    phoneConfig: personaPhoneConfig(who, { seed: 1, serviceCode: "*919#" }),
    target: TARGET,
    trace,
    ledgerSnapshot,
    evidence,
    draft: draft(list),
    verdicts,
  };
}

export function complaint(id: string, kind: string | null, cites: readonly string[], text = "A problem."): RawComplaint {
  return { id, text, kind, cites };
}
