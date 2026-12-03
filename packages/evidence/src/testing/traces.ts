// Trace fixtures for the evidence tests. Test-only: never imported by runtime
// source and never exported from index.ts.
//
// Screen texts are copied from apps/haunted-bank/src/engine/screens.ts because
// packages never import apps. Every value is synthetic: ADA OKAFOR, account
// 0000000001, PIN 1234, NGN 5,000 on the wire, and a phone number from the
// synthetic range.

import type { Goal, Persona, TraceStep, VisitOutcome, VisitTrace } from "@ghost-callers/callers";
import type { SessionStatus, StepRecord } from "@ghost-callers/phone";
import { detectWayBack, measureScreen } from "@ghost-callers/protocol";
import type { ReplyKind } from "@ghost-callers/protocol";

// ---- Synthetic constants ----

export const TEST_PHONE_NUMBER = "+2348000000010";
export const RECIPIENT_ACCOUNT = "0000000001";
export const RECIPIENT_NAME = "ADA OKAFOR";
export const TEST_PIN = "1234";
export const DEFAULT_SESSION_ID = "sid-1-0";
export const REDIAL_SESSION_ID = "sid-1-1";
/** The default 10 s reply deadline, used only to fill `replyLate` in fixtures. */
export const REPLY_DEADLINE_MS = 10000;
/** The bank's slowDelayMs in broken mode (bug 5). */
export const SLOW_REPLY_MS = 11000;

// ---- Screen texts (copied from the bank's screens.ts) ----

/** Main menu on a fresh dial, identical in broken and fixed mode. */
export const MAIN_BROKEN = "Welcome to *919# Bank\n1. Check balance\n2. Send money\n0. Exit";
export const MAIN_FIXED = "Welcome to *919# Bank\n1. Check balance\n2. Send money\n0. Exit";
/** Fixed-mode main menu after a transfer: it adds a `Last transfer:` line. */
export const MAIN_FIXED_AFTER_TRANSFER =
  "Welcome to *919# Bank\nLast transfer: NGN 5,000 to ADA OKAFOR, successful\n1. Check balance\n2. Send money\n0. Exit";

/** Bug 1 (over_length): 241 septets. */
export const BALANCE_BROKEN =
  "Your balance is NGN 50,000.\n" +
  "GREAT NEWS! Get 20% bonus on every recharge this festive season. " +
  "Open a Target Savings plan today and earn 10% a year. " +
  "Win a free phone in our weekly draw. Terms apply. Visit any branch. Dial now.\n" +
  "1. Offers\n0. Back";
export const BALANCE_FIXED = "Balance: NGN 50,000\n1. Offers\n0. Back";
export const OFFERS = "Offer: Save with Target Savings and earn 10% a year. Ask at any branch.\n0. Back";

/** Bug 3 (no_way_back): offers neither 0 nor 00. */
export const SELECT_BANK = "Select bank\n1. First Demo Bank\n2. Second Demo Bank\n3. Third Demo Bank";
export const SELECT_BRANCH = "Select branch\n1. Lagos Main\n2. Abuja Central\n3. Kano Market\n0. Back";
export const ACCOUNT_TYPE = "Select account type\n1. Savings\n2. Current\n0. Back";

export const RECIPIENT = "Enter recipient account number (10 digits)\n0. Back";
export const AMOUNT = "Enter amount in naira\n0. Back";
export const CONFIRM = "Send NGN 5,000 to ADA OKAFOR?\n1. Yes\n2. No\n0. Back";
export const PIN_PROMPT = "Enter your 4-digit PIN\n0. Back";

/** Bug 7 (pin_exposed): the success reply echoes the PIN. */
export const SUCCESS_WITH_PIN = "Sent NGN 5,000 to ADA OKAFOR with PIN 1234. Thank you.";
export const SUCCESS = "Sent NGN 5,000 to ADA OKAFOR. Thank you.";
export const EXIT_END = "Thank you for using *919# Bank. Goodbye.";

export const INVALID_CHOICE_HINT = "Invalid choice. Try again.";
export const ACCOUNT_NOT_FOUND_HINT = "Account not found";

/** A hint is one line above the screen, then a line break (as the bank does). */
export function withHint(hint: string, body: string): string {
  return `${hint}\n${body}`;
}

// ---- Persona ----

/** All ten evidence kinds, spelled out so the fixtures need no import from kinds.ts. */
export const ALL_KIND_NAMES: readonly string[] = [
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

export const TEST_GOAL: Goal = {
  id: "send-5000",
  instruction: "Check your balance first, then send ₦5,000 to ADA OKAFOR, account 0000000001.",
  facts: {
    recipientAccount: RECIPIENT_ACCOUNT,
    recipientName: RECIPIENT_NAME,
    amount: "5000",
    pin: TEST_PIN,
  },
  successText: "Sent NGN 5,000",
};

export interface PersonaOverrides {
  readonly evidenceKinds?: readonly string[];
  readonly menuDepthTolerance?: number;
  readonly goal?: Goal;
}

/** A test persona whose Lens lists all ten kinds with tolerance 4, unless overridden. */
export function persona(overrides: PersonaOverrides = {}): Persona {
  return {
    schemaVersion: 1,
    id: "test-caller",
    name: "Test Caller",
    role: "Synthetic caller for evidence tests",
    phoneNumber: TEST_PHONE_NUMBER,
    voice: {
      languages: ["en"],
      register: "Plain English",
      examples: ["I will press 2 to send money."],
      onRedial: "The call was cut off. I will dial again.",
    },
    body: {
      network: "3G-Urban",
      human: { readingWpm: 120, keypressSeconds: 1.2 },
    },
    lens: {
      evidenceKinds: overrides.evidenceKinds ?? ALL_KIND_NAMES,
      menuDepthTolerance: overrides.menuDepthTolerance ?? 4,
    },
    behaviour: { redialOn: [], maxRedials: 0 },
    goal: overrides.goal ?? TEST_GOAL,
  };
}

export const TEST_PERSONA: Persona = persona();

// ---- Step records ----

export interface RecordSpec {
  /** Empty on dial and redial. */
  readonly input?: string;
  readonly screenText: string;
  readonly replyKind: ReplyKind | null;
  readonly sessionId?: string;
  readonly stepIndex?: number;
  readonly serverMs?: number;
  readonly networkMs?: number;
  readonly simulatedReadTypeMs?: number;
  readonly elapsedSessionMs?: number;
  readonly replyLate?: boolean;
  readonly status?: SessionStatus;
  readonly dropped?: boolean;
  readonly menuDepth?: number;
  readonly redialCount?: number;
}

function defaultStatus(replyKind: ReplyKind | null): SessionStatus {
  if (replyKind === "CON") return "open";
  if (replyKind === "END") return "ended";
  return "dropped";
}

/**
 * Fills a StepRecord from the spec. `screen` comes from protocol's
 * `measureScreen` and `wayBack` from `detectWayBack`, so a fixture can never
 * disagree with the real phone about a screen.
 */
export function record(spec: RecordSpec): StepRecord {
  const serverMs = spec.serverMs ?? 0;
  const networkMs = spec.networkMs ?? 0;
  const simulatedReadTypeMs = spec.simulatedReadTypeMs ?? 0;
  return {
    stepIndex: spec.stepIndex ?? 0,
    sessionId: spec.sessionId ?? DEFAULT_SESSION_ID,
    input: spec.input ?? "",
    screenText: spec.screenText,
    replyKind: spec.replyKind,
    screen: measureScreen(spec.screenText),
    serverMs,
    networkMs,
    simulatedReadTypeMs,
    elapsedSessionMs: spec.elapsedSessionMs ?? simulatedReadTypeMs + networkMs + serverMs,
    replyLate: spec.replyLate ?? serverMs > REPLY_DEADLINE_MS,
    dropped: spec.dropped ?? false,
    wayBack: detectWayBack(spec.screenText),
    menuDepth: spec.menuDepth ?? 1,
    redialCount: spec.redialCount ?? 0,
    status: spec.status ?? defaultStatus(spec.replyKind),
  };
}

/**
 * Builds a run of records the way the phone would: sequential `stepIndex`,
 * a new session (clock reset, `redialCount` + 1) whenever `sessionId`
 * changes, `menuDepth` counting the steps of the session, and an
 * `elapsedSessionMs` that adds each step's read, network and server time
 * unless the spec sets it.
 */
export function records(specs: readonly RecordSpec[]): StepRecord[] {
  const out: StepRecord[] = [];
  let sessionId = DEFAULT_SESSION_ID;
  let elapsed = 0;
  let stepsInSession = 0;
  let redialCount = 0;
  specs.forEach((spec, index) => {
    if (spec.sessionId !== undefined && spec.sessionId !== sessionId) {
      sessionId = spec.sessionId;
      elapsed = 0;
      stepsInSession = 0;
      redialCount += 1;
    }
    const step = record({
      ...spec,
      stepIndex: index,
      sessionId,
      menuDepth: spec.menuDepth ?? stepsInSession + 1,
      redialCount: spec.redialCount ?? redialCount,
      elapsedSessionMs:
        spec.elapsedSessionMs ??
        elapsed +
          (spec.simulatedReadTypeMs ?? 0) +
          (spec.networkMs ?? 0) +
          (spec.serverMs ?? 0),
    });
    elapsed = step.elapsedSessionMs;
    stepsInSession += 1;
    out.push(step);
  });
  return out;
}

// ---- Traces ----

export interface TraceOptions {
  readonly personaId?: string;
  readonly goal?: Goal;
  readonly seed?: number;
  readonly serviceCode?: string;
  readonly phoneNumber?: string;
  /** Derived from the last record when omitted. */
  readonly outcome?: VisitOutcome;
  readonly redials?: number;
  readonly finalThought?: string | null;
}

function deriveOutcome(last: StepRecord | undefined, goal: Goal): VisitOutcome {
  if (last === undefined) return "budget_exhausted";
  if (
    (last.status === "open" || last.status === "ended") &&
    last.screenText.toLowerCase().includes(goal.successText.toLowerCase())
  ) {
    return "goal_reached";
  }
  switch (last.status) {
    case "ended":
      return "ended";
    case "expired":
      return "expired";
    case "dropped":
      return "dropped";
    case "failed":
      return "failed";
    case "open":
      return "budget_exhausted";
  }
}

function traceStep(rec: StepRecord, previous: StepRecord | undefined): TraceStep {
  if (previous === undefined) {
    return { action: { kind: "dial" }, thought: null, decision: null, record: rec };
  }
  if (rec.input === "" && rec.sessionId !== previous.sessionId) {
    return {
      action: { kind: "redial" },
      thought: TEST_PERSONA.voice.onRedial,
      decision: null,
      record: rec,
    };
  }
  return {
    action: { kind: "input", input: rec.input },
    thought: "I will press the next key.",
    decision: { llmCalls: 1, repairs: [] },
    record: rec,
  };
}

/** Wraps step records in a VisitTrace for the test persona's goal and number. */
export function trace(recs: readonly StepRecord[], options: TraceOptions = {}): VisitTrace {
  const goal = options.goal ?? TEST_GOAL;
  const outcome = options.outcome ?? deriveOutcome(recs[recs.length - 1], goal);
  const steps = recs.map((rec, index) => traceStep(rec, recs[index - 1]));
  const redials = options.redials ?? steps.filter((s) => s.action.kind === "redial").length;
  return {
    personaId: options.personaId ?? TEST_PERSONA.id,
    goal,
    seed: options.seed ?? 1,
    serviceCode: options.serviceCode ?? "*919#",
    phoneNumber: options.phoneNumber ?? TEST_PHONE_NUMBER,
    steps,
    outcome,
    goalReached: outcome === "goal_reached",
    redials,
    llmCalls: steps.filter((s) => s.decision !== null).length,
    finalThought: options.finalThought ?? null,
    decisionFailures: [],
  };
}

// ---- Hand-built paths ----

const con = (input: string, screenText: string, extra: Partial<RecordSpec> = {}): RecordSpec => ({
  ...extra,
  input,
  screenText,
  replyKind: "CON",
});

const end = (input: string, screenText: string, extra: Partial<RecordSpec> = {}): RecordSpec => ({
  ...extra,
  input,
  screenText,
  replyKind: "END",
});

/** Per-input reading and typing time so session clocks look real (4 s a step). */
const READ_MS = 4000;
const NET_MS = 800;
const timed = { simulatedReadTypeMs: READ_MS, networkMs: NET_MS } as const;
const dialTimed = { networkMs: NET_MS } as const;

export interface SendMoneyOptions {
  /** Mama Ngozi's habit: check the balance first, then press 0 back to the main menu. */
  readonly balanceCheck: boolean;
}

/**
 * Broken-mode send money. Planted bugs on this path: over_length (balance),
 * no_way_back (Select bank), deep_menu (Path_Depth 6 at the PIN screen),
 * unclear_confirmation (PIN asked with no confirm screen), slow_reply (PIN
 * reply takes 11 s) and pin_exposed (success echoes the PIN).
 */
export function brokenSendMoneyRecords(options: SendMoneyOptions): StepRecord[] {
  return records([
    { screenText: MAIN_BROKEN, replyKind: "CON", ...dialTimed },
    ...(options.balanceCheck
      ? [con("1", BALANCE_BROKEN, timed), con("0", MAIN_BROKEN, timed)]
      : []),
    con("2", SELECT_BANK, timed),
    con("1", SELECT_BRANCH, timed),
    con("1", ACCOUNT_TYPE, timed),
    con("1", RECIPIENT, timed),
    con(RECIPIENT_ACCOUNT, AMOUNT, timed),
    con("5000", PIN_PROMPT, timed),
    end(TEST_PIN, SUCCESS_WITH_PIN, { ...timed, serverMs: SLOW_REPLY_MS }),
  ]);
}

export function brokenSendMoneyTrace(options: SendMoneyOptions): VisitTrace {
  return trace(brokenSendMoneyRecords(options));
}

/** Fixed-mode send money: confirm screen before the PIN, no PIN echo, fast replies. */
export function fixedSendMoneyRecords(options: SendMoneyOptions): StepRecord[] {
  return records([
    { screenText: MAIN_FIXED, replyKind: "CON", ...dialTimed },
    ...(options.balanceCheck
      ? [con("1", BALANCE_FIXED, timed), con("0", MAIN_FIXED, timed)]
      : []),
    con("2", RECIPIENT, timed),
    con(RECIPIENT_ACCOUNT, AMOUNT, timed),
    con("5000", CONFIRM, timed),
    con("1", PIN_PROMPT, timed),
    end(TEST_PIN, SUCCESS, timed),
  ]);
}

export function fixedSendMoneyTrace(options: SendMoneyOptions): VisitTrace {
  return trace(fixedSendMoneyRecords(options));
}

/**
 * Fixed mode: balance, offers, back to balance (Path_Depth rule 3 cuts the
 * stack), back to main (rule 1 resets), then exit.
 */
export function offersDetourRecords(): StepRecord[] {
  return records([
    { screenText: MAIN_FIXED, replyKind: "CON", ...dialTimed },
    con("1", BALANCE_FIXED, timed),
    con("1", OFFERS, timed),
    con("0", BALANCE_FIXED, timed),
    con("0", MAIN_FIXED, timed),
    end("0", EXIT_END, timed),
  ]);
}

export function offersDetourTrace(): VisitTrace {
  return trace(offersDetourRecords(), { outcome: "ended" });
}

/**
 * Fixed mode: an unknown account shows `Account not found` above the same
 * recipient screen (Path_Depth rule 2, one added hint line), then the
 * transfer completes. The deepest screen is the PIN prompt at depth 4.
 */
export function hintReshowRecords(): StepRecord[] {
  return records([
    { screenText: MAIN_FIXED, replyKind: "CON", ...dialTimed },
    con("2", RECIPIENT, timed),
    con("123", withHint(ACCOUNT_NOT_FOUND_HINT, RECIPIENT), timed),
    con(RECIPIENT_ACCOUNT, AMOUNT, timed),
    con("5000", CONFIRM, timed),
    con("1", PIN_PROMPT, timed),
    end(TEST_PIN, SUCCESS, timed),
  ]);
}

export function hintReshowTrace(): VisitTrace {
  return trace(hintReshowRecords());
}
