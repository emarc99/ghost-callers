import type { VisitOutcome } from "@ghost-callers/callers";
import { describe, expect, it } from "vitest";
import { collectEvidence } from "./collect.js";
import { EVIDENCE_KINDS } from "./kinds.js";
import type { EvidenceKind } from "./kinds.js";
import { pathDepths } from "./measure.js";
import {
  AMOUNT,
  BALANCE_BROKEN,
  BALANCE_FIXED,
  MAIN_FIXED,
  PIN_PROMPT,
  RECIPIENT,
  RECIPIENT_ACCOUNT,
  REDIAL_SESSION_ID,
  SELECT_BANK,
  SLOW_REPLY_MS,
  SUCCESS,
  SUCCESS_WITH_PIN,
  TEST_PERSONA,
  TEST_PHONE_NUMBER,
  brokenSendMoneyRecords,
  brokenSendMoneyTrace,
  fixedSendMoneyRecords,
  fixedSendMoneyTrace,
  hintReshowRecords,
  hintReshowTrace,
  offersDetourRecords,
  offersDetourTrace,
  persona,
  records,
  trace,
} from "./testing/traces.js";
import type { EvidenceItem, LedgerDebit } from "./types.js";

function pick<K extends EvidenceKind>(items: readonly EvidenceItem[], kind: K): Extract<EvidenceItem, { kind: K }>[] {
  return items.filter((i): i is Extract<EvidenceItem, { kind: K }> => i.kind === kind);
}

const collect = (t: ReturnType<typeof trace>, ledger?: { debits: readonly LedgerDebit[] }) =>
  collectEvidence(t, TEST_PERSONA, ledger);

const NOT_IN_FIXED: readonly EvidenceKind[] = [
  "over_length",
  "no_way_back",
  "deep_menu",
  "unclear_confirmation",
  "pin_exposed",
  "double_charge",
];

describe("pathDepths", () => {
  it("scores broken send money 6 with or without the balance detour", () => {
    const withBalance = pathDepths(brokenSendMoneyRecords({ balanceCheck: true }));
    expect(withBalance).toEqual([0, 1, 0, 1, 2, 3, 4, 5, 6]);
    const without = pathDepths(brokenSendMoneyRecords({ balanceCheck: false }));
    expect(without).toEqual([0, 1, 2, 3, 4, 5, 6]);
  });

  it("scores fixed send money 4 with the balance detour", () => {
    expect(pathDepths(fixedSendMoneyRecords({ balanceCheck: true }))).toEqual([0, 1, 0, 1, 2, 3, 4]);
    expect(pathDepths(fixedSendMoneyRecords({ balanceCheck: false }))).toEqual([0, 1, 2, 3, 4]);
  });

  it("cuts the stack on an offers-then-back detour (rule 3) and resets at the root (rule 1)", () => {
    expect(pathDepths(offersDetourRecords())).toEqual([0, 1, 2, 1, 0]);
  });

  it("keeps the depth when a screen is re-shown with one added hint line (rule 2)", () => {
    expect(pathDepths(hintReshowRecords())).toEqual([0, 1, 1, 2, 3, 4]);
  });

  it("removes the last text on a back key to an unrecognised screen (rule 4)", () => {
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "2", screenText: RECIPIENT, replyKind: "CON" },
      { input: "1", screenText: AMOUNT, replyKind: "CON" },
      { input: "0", screenText: "Something new\n0. Back", replyKind: "CON" },
    ]);
    expect(pathDepths(recs)).toEqual([0, 1, 2, 1]);
  });
});

describe("deep_menu", () => {
  it("records one item (depth 6, tolerance 4) for broken send money, with the balance detour", () => {
    const t = brokenSendMoneyTrace({ balanceCheck: true });
    const items = pick(collect(t), "deep_menu");
    expect(items).toHaveLength(1);
    const item = items[0];
    expect(item?.depth).toBe(6);
    expect(item?.tolerance).toBe(4);
    expect(item?.summary).toBe("reached 6 screens below the first menu, tolerance 4");
    // Anchored at the first step above the tolerance: the amount screen (depth 5).
    const anchor = t.steps.find((s) => s.record.screenText === AMOUNT);
    expect(item?.stepIndex).toBe(anchor?.record.stepIndex);
  });

  it("records none for fixed send money at depth 4", () => {
    expect(pick(collect(fixedSendMoneyTrace({ balanceCheck: true })), "deep_menu")).toHaveLength(0);
  });

  it("records none for the offers detour or the hint re-show", () => {
    expect(pick(collect(offersDetourTrace()), "deep_menu")).toHaveLength(0);
    expect(pick(collect(hintReshowTrace()), "deep_menu")).toHaveLength(0);
  });
});

describe("screen evidence", () => {
  it("records over_length for the broken balance screen only", () => {
    const t = brokenSendMoneyTrace({ balanceCheck: true });
    const [item] = pick(collect(t), "over_length");
    const rec = t.steps.find((s) => s.record.screenText === BALANCE_BROKEN)?.record;
    expect(item?.stepIndex).toBe(rec?.stepIndex);
    expect(item?.length).toBe(rec?.screen.length);
    expect(item?.limit).toBe(rec?.screen.limit);
    expect(item?.encoding).toBe("gsm7");
    expect(item?.summary).toBe(
      `step ${rec?.stepIndex} screen 'Your balance is NGN 50,000.' is ${rec?.screen.length} septets, limit ${rec?.screen.limit}`,
    );
    expect(pick(collect(fixedSendMoneyTrace({ balanceCheck: true })), "over_length")).toHaveLength(0);
  });

  it("records no_way_back for Select bank only", () => {
    const t = brokenSendMoneyTrace({ balanceCheck: false });
    const items = pick(collect(t), "no_way_back");
    expect(items).toHaveLength(1);
    const rec = t.steps.find((s) => s.record.screenText === SELECT_BANK)?.record;
    expect(items[0]?.stepIndex).toBe(rec?.stepIndex);
    expect(items[0]?.summary).toBe(`step ${rec?.stepIndex} screen 'Select bank' offers no 0 or 00`);
    expect(pick(collect(fixedSendMoneyTrace({ balanceCheck: false })), "no_way_back")).toHaveLength(0);
  });

  it("records a repeated identical screen only at its first step", () => {
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "2", screenText: SELECT_BANK, replyKind: "CON" },
      { input: "9", screenText: SELECT_BANK, replyKind: "CON" },
    ]);
    const items = pick(collect(trace(recs)), "no_way_back");
    expect(items.map((i) => i.stepIndex)).toEqual([1]);
  });
});

describe("unclear_confirmation", () => {
  it("records PIN-before-payee with both parts missing", () => {
    const t = brokenSendMoneyTrace({ balanceCheck: false });
    const items = pick(collect(t), "unclear_confirmation");
    expect(items).toHaveLength(1);
    const pinStep = t.steps.find((s) => s.record.screenText === PIN_PROMPT)?.record.stepIndex;
    expect(items[0]?.stepIndex).toBe(pinStep);
    expect(items[0]?.amountShown).toBe(false);
    expect(items[0]?.recipientShown).toBe(false);
    expect(items[0]?.summary).toBe(`step ${pinStep} asks for the PIN before showing the amount and the recipient`);
  });

  it("names only the missing amount when the recipient was shown", () => {
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "2", screenText: "Send to ADA OKAFOR?\n0. Back", replyKind: "CON" },
      { input: "1", screenText: PIN_PROMPT, replyKind: "CON" },
    ]);
    const [item] = pick(collect(trace(recs)), "unclear_confirmation");
    expect(item?.amountShown).toBe(false);
    expect(item?.recipientShown).toBe(true);
    expect(item?.summary).toBe("step 2 asks for the PIN before showing the amount");
  });

  it("records none for the fixed path", () => {
    expect(pick(collect(fixedSendMoneyTrace({ balanceCheck: true })), "unclear_confirmation")).toHaveLength(0);
  });
});

describe("pin_exposed", () => {
  it("records the PIN echo on the success screen with the PIN masked", () => {
    const t = brokenSendMoneyTrace({ balanceCheck: false });
    const items = pick(collect(t), "pin_exposed");
    expect(items).toHaveLength(1);
    const rec = t.steps[t.steps.length - 1]?.record;
    expect(items[0]?.stepIndex).toBe(rec?.stepIndex);
    expect(items[0]?.summary).not.toContain("1234");
    expect(items[0]?.summary).not.toMatch(/PIN 1/);
    expect(items[0]?.summary).toContain("with PIN **");
    expect(items[0]?.summary.endsWith("shows the PIN")).toBe(true);
    expect(SUCCESS_WITH_PIN).toContain("1234");
  });

  it("masks the PIN as **** in a short label", () => {
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "1234", screenText: "PIN 1234 ok", replyKind: "CON" },
    ]);
    const [item] = pick(collect(trace(recs)), "pin_exposed");
    expect(item?.summary).toBe("step 1 screen 'PIN **** ok' shows the PIN");
  });

  it("records none on the fixed path", () => {
    expect(pick(collect(fixedSendMoneyTrace({ balanceCheck: false })), "pin_exposed")).toHaveLength(0);
  });
});

describe("double_charge", () => {
  const debit = (id: string, sessionId: string, phoneNumber = TEST_PHONE_NUMBER): LedgerDebit => ({
    id,
    phoneNumber,
    recipientAccount: RECIPIENT_ACCOUNT,
    amountNaira: 5000,
    sessionId,
  });
  const redialTrace = () =>
    trace(
      records([
        { screenText: MAIN_FIXED, replyKind: "CON" },
        { input: "2", screenText: RECIPIENT, replyKind: "CON" },
        { screenText: MAIN_FIXED, replyKind: "CON", sessionId: REDIAL_SESSION_ID },
        { input: "2", screenText: RECIPIENT, replyKind: "CON" },
        { input: RECIPIENT_ACCOUNT, screenText: SUCCESS, replyKind: "END" },
      ]),
    );
  const SID1 = "sid-1-0";

  it("records two debits after a redial, anchored at the last step", () => {
    const t = redialTrace();
    const items = pick(collect(t, { debits: [debit("D1", SID1), debit("D2", REDIAL_SESSION_ID)] }), "double_charge");
    expect(items).toHaveLength(1);
    expect(items[0]?.stepIndex).toBe(4);
    expect(items[0]?.debits.map((d) => d.id)).toEqual(["D1", "D2"]);
    expect(items[0]?.summary).toBe("2 debits of NGN 5,000 to 0000000001 in one visit (D1, D2)");
  });

  it("ignores debits from another number or another session", () => {
    const t = redialTrace();
    const ledger = {
      debits: [debit("D1", SID1), debit("D2", REDIAL_SESSION_ID, "+2348000000011"), debit("D3", "sid-9-0")],
    };
    expect(pick(collect(t, ledger), "double_charge")).toHaveLength(0);
  });

  it("records none without a snapshot or with one debit", () => {
    const t = redialTrace();
    expect(pick(collect(t), "double_charge")).toHaveLength(0);
    expect(pick(collect(t, { debits: [debit("D1", SID1)] }), "double_charge")).toHaveLength(0);
  });

  it("records none for the fixed path with its single debit", () => {
    const t = fixedSendMoneyTrace({ balanceCheck: true });
    expect(pick(collect(t, { debits: [debit("D1", SID1)] }), "double_charge")).toHaveLength(0);
  });
});

describe("timing evidence", () => {
  it("records slow_reply for a late reply and none for fast ones", () => {
    const t = brokenSendMoneyTrace({ balanceCheck: false });
    const items = pick(collect(t), "slow_reply");
    expect(items).toHaveLength(1);
    expect(items[0]?.serverMs).toBe(SLOW_REPLY_MS);
    expect(items[0]?.summary).toMatch(/^step \d+ reply '.*' took 11\.0 s$/);
    expect(pick(collect(fixedSendMoneyTrace({ balanceCheck: false })), "slow_reply")).toHaveLength(0);
  });

  it("records session_timeout with the label from the previous step when the screen is empty", () => {
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "2", screenText: RECIPIENT, replyKind: "CON" },
      { input: "5", screenText: "", replyKind: null, status: "expired", elapsedSessionMs: 181000 },
    ]);
    const [item] = pick(collect(trace(recs)), "session_timeout");
    expect(item?.stepIndex).toBe(2);
    expect(item?.elapsedSessionMs).toBe(181000);
    expect(item?.summary).toBe("session expired at 181.0 s on 'Enter recipient account number (10 digit'");
  });

  it("uses the expired step's own text when it has one, and records none for open sessions", () => {
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "2", screenText: "Session expired.", replyKind: "END", status: "expired", elapsedSessionMs: 180000 },
    ]);
    const [item] = pick(collect(trace(recs)), "session_timeout");
    expect(item?.summary).toBe("session expired at 180.0 s on 'Session expired.'");
    expect(pick(collect(fixedSendMoneyTrace({ balanceCheck: true })), "session_timeout")).toHaveLength(0);
  });
});

describe("input_kills_session", () => {
  it("records an END after an unoffered option", () => {
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "9", screenText: "Session ended.", replyKind: "END" },
    ]);
    const [item] = pick(collect(trace(recs)), "input_kills_session");
    expect(item?.stepIndex).toBe(1);
    expect(item?.previousStepIndex).toBe(0);
    expect(item?.summary).toBe("step 1 input ended the session at 'Welcome to *919# Bank'");
  });

  it("records a non-digit input on a digit-entry screen", () => {
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "2", screenText: PIN_PROMPT, replyKind: "CON" },
      { input: "abc", screenText: "Session ended.", replyKind: "END" },
    ]);
    expect(pick(collect(trace(recs)), "input_kills_session")).toHaveLength(1);
  });

  it("records none for an offered option, a back key, or a goal match", () => {
    expect(pick(collect(offersDetourTrace()), "input_kills_session")).toHaveLength(0);
    const recs = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "9", screenText: SUCCESS, replyKind: "END" },
    ]);
    expect(pick(collect(trace(recs)), "input_kills_session")).toHaveLength(0);
    const recs2 = records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "1", screenText: "Bye", replyKind: "END" },
    ]);
    expect(pick(collect(trace(recs2)), "input_kills_session")).toHaveLength(0);
  });
});

describe("goal_not_completed", () => {
  const recs = () =>
    records([
      { screenText: MAIN_FIXED, replyKind: "CON" },
      { input: "1", screenText: BALANCE_FIXED, replyKind: "CON" },
    ]);
  const recorded: readonly VisitOutcome[] = ["hung_up", "ended", "dropped", "expired", "failed", "budget_exhausted"];
  const inconclusive: readonly VisitOutcome[] = ["goal_reached", "decision_failed", "llm_error", "phone_rejected"];

  it.each(recorded)("records one for %s", (outcome) => {
    const items = pick(collect(trace(recs(), { outcome })), "goal_not_completed");
    expect(items).toHaveLength(1);
    expect(items[0]?.outcome).toBe(outcome);
    expect(items[0]?.stepIndex).toBe(1);
    expect(items[0]?.summary).toBe(`never saw 'Sent NGN 5,000'; the visit ended as ${outcome} at step 1`);
  });

  it.each(inconclusive)("records none for %s", (outcome) => {
    expect(pick(collect(trace(recs(), { outcome })), "goal_not_completed")).toHaveLength(0);
  });
});

describe("fixed mode", () => {
  it("produces none of the planted-bug kinds", () => {
    const ledger = {
      debits: [
        {
          id: "D1",
          phoneNumber: TEST_PHONE_NUMBER,
          recipientAccount: RECIPIENT_ACCOUNT,
          amountNaira: 5000,
          sessionId: "sid-1-0",
        },
      ],
    };
    const traces = [
      fixedSendMoneyTrace({ balanceCheck: true }),
      fixedSendMoneyTrace({ balanceCheck: false }),
      offersDetourTrace(),
      hintReshowTrace(),
    ];
    for (const t of traces) {
      const kinds = collect(t, ledger).map((i) => i.kind);
      for (const kind of NOT_IN_FIXED) expect(kinds).not.toContain(kind);
    }
  });
});

describe("collectEvidence shape", () => {
  const withLedger = () => ({
    debits: [] as LedgerDebit[],
  });

  it("filters by the Lens and ignores non-kind entries", () => {
    const t = brokenSendMoneyTrace({ balanceCheck: true });
    const p = persona({ evidenceKinds: ["over_length", "confusing_wording"] });
    const items = collectEvidence(t, p, withLedger());
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((i) => i.kind === "over_length")).toBe(true);
  });

  it("numbers E1..En by step then kind order", () => {
    const items = collect(brokenSendMoneyTrace({ balanceCheck: true }));
    expect(items.length).toBeGreaterThan(3);
    items.forEach((item, i) => expect(item.id).toBe(`E${i + 1}`));
    for (let i = 1; i < items.length; i++) {
      const a = items[i - 1];
      const b = items[i];
      if (a === undefined || b === undefined) throw new Error("missing item");
      expect(a.stepIndex <= b.stepIndex).toBe(true);
      if (a.stepIndex === b.stepIndex) {
        expect(EVIDENCE_KINDS.indexOf(a.kind) <= EVIDENCE_KINDS.indexOf(b.kind)).toBe(true);
      }
    }
  });

  it("freezes the list, items and nested debits", () => {
    const debit = (id: string, sessionId: string): LedgerDebit => ({
      id,
      phoneNumber: TEST_PHONE_NUMBER,
      recipientAccount: RECIPIENT_ACCOUNT,
      amountNaira: 5000,
      sessionId,
    });
    const t = trace(
      records([
        { screenText: MAIN_FIXED, replyKind: "CON" },
        { screenText: MAIN_FIXED, replyKind: "CON", sessionId: REDIAL_SESSION_ID },
      ]),
    );
    const items = collect(t, { debits: [debit("D1", "sid-1-0"), debit("D2", REDIAL_SESSION_ID)] });
    const [dc] = pick(items, "double_charge");
    expect(Object.isFrozen(items)).toBe(true);
    expect(Object.isFrozen(dc)).toBe(true);
    expect(Object.isFrozen(dc?.debits)).toBe(true);
    expect(Object.isFrozen(dc?.debits[0])).toBe(true);
  });

  it("is deterministic and survives a JSON round trip", () => {
    const t = brokenSendMoneyTrace({ balanceCheck: true });
    const first = collect(t);
    expect(collect(t)).toEqual(first);
    expect(JSON.parse(JSON.stringify(first))).toEqual(first);
  });

  it("returns an empty frozen list for an empty trace", () => {
    const items = collect(trace([]));
    expect(items).toEqual([]);
    expect(Object.isFrozen(items)).toBe(true);
  });
});
