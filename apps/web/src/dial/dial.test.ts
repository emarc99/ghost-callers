import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_BANK_CONFIG,
  formatNaira,
  handleUssdStep,
  isSyntheticMsisdn,
  seedLedger,
} from "@ghost-callers/haunted-bank/engine";
import type { BankMode } from "@ghost-callers/haunted-bank/engine";
import { isDtmfKey } from "../audio/dtmf.js";
import type { DtmfKey } from "../audio/dtmf.js";
import { UI_CONFIG } from "../config.js";
import { dialReducer, initialDial } from "./dial.js";
import type { DialEnv, DialEvent, DialState } from "./dial.js";

// Dial tab engine test (task 8.3). The reducer runs against the real Engine;
// nothing here is stubbed.

const env: DialEnv = { bank: DEFAULT_BANK_CONFIG, ui: UI_CONFIG };
const PHONE = UI_CONFIG.dial.phoneNumber;
const CODE = UI_CONFIG.serviceCode;
const PIN = "1234";
const RUNS = { seed: 919, numRuns: 100 } as const;

function step(state: DialState, event: DialEvent): DialState {
  return dialReducer(state, event, env);
}

function typeKeys(state: DialState, keys: string): DialState {
  let next = state;
  for (const ch of keys) {
    if (!isDtmfKey(ch)) throw new Error(`Not a keypad key: ${ch}`);
    next = step(next, { type: "key", key: ch });
  }
  return next;
}

/** What the Engine answers for the turn about to be sent from `state`. */
function engineFor(state: DialState, typed: string, nowMs: number) {
  const inputs = state.session === null ? [] : [...state.session.inputs, typed];
  return handleUssdStep({
    mode: state.mode,
    config: DEFAULT_BANK_CONFIG,
    phoneNumber: PHONE,
    sessionId: state.session?.id ?? `web-${state.sessionCount + 1}`,
    text: inputs.join("*"),
    nowMs,
    ledger: state.ledger,
  });
}

/** Types `typed`, presses Call, and reveals the reply at its due time. */
function sendOnly(state: DialState, typed: string, nowMs: number): DialState {
  return step(typeKeys(state, typed), { type: "send", nowMs });
}

function turn(state: DialState, typed: string, nowMs: number): DialState {
  const sent = sendOnly(state, typed, nowMs);
  if (sent.pending === null) return sent;
  return step(sent, { type: "reveal", nowMs: sent.pending.revealAtMs });
}

/** A turn whose revealed screen and ledger are checked against the Engine. */
function checkedTurn(state: DialState, typed: string, nowMs: number): DialState {
  const expected = engineFor(state, typed, nowMs);
  const next = turn(state, typed, nowMs);
  expect(next.screen).toEqual(expected.reply);
  expect(next.ledger).toEqual(expected.ledger);
  expect(next.lastReplyMs).toBe(expected.serverDelayMs);
  return next;
}

function dialTo(mode: BankMode, path: readonly string[]): DialState {
  let state = checkedTurn(initialDial(mode, DEFAULT_BANK_CONFIG), CODE, 1000);
  path.forEach((typed, i) => {
    state = checkedTurn(state, typed, 2000 + i * 1000);
  });
  return state;
}

function balanceOf(state: DialState): number | undefined {
  return state.ledger.callers[PHONE]?.balanceNaira;
}

function assertInvariants(prev: DialState, next: DialState): void {
  expect(next.phase === "waiting").toBe(next.pending !== null);
  if (next.phase === "waiting" || next.phase === "open") expect(next.session).not.toBeNull();
  expect(next.typed.length).toBeLessThanOrEqual(UI_CONFIG.dial.maxTypedLength);
  // The debit list only grows: the old list is a prefix of the new one.
  expect(next.ledger.debits.length).toBeGreaterThanOrEqual(prev.ledger.debits.length);
  expect(next.ledger.debits.slice(0, prev.ledger.debits.length)).toEqual(prev.ledger.debits);
}

describe("Dial tab setup", () => {
  it("uses a synthetic phone number that the seeded ledger knows", () => {
    expect(isSyntheticMsisdn(PHONE)).toBe(true);
    expect(seedLedger(DEFAULT_BANK_CONFIG).callers[PHONE]).toBeDefined();
    expect(initialDial("broken", DEFAULT_BANK_CONFIG).ledger).toEqual(seedLedger(DEFAULT_BANK_CONFIG));
  });
});

describe("Dial tab dial, send and reveal", () => {
  it.each(["broken", "fixed"] as const)("shows the Engine's first screen in %s mode", (mode) => {
    const idle = initialDial(mode, DEFAULT_BANK_CONFIG);
    const sent = sendOnly(idle, CODE, 5000);
    const expected = handleUssdStep({
      mode,
      config: DEFAULT_BANK_CONFIG,
      phoneNumber: PHONE,
      sessionId: "web-1",
      text: "",
      nowMs: 5000,
      ledger: idle.ledger,
    });
    expect(sent.phase).toBe("waiting");
    expect(sent.screen).toBeNull();
    expect(sent.pending?.reply).toEqual(expected.reply);

    const open = step(sent, { type: "reveal", nowMs: 5000 + expected.serverDelayMs * UI_CONFIG.dial.serverDelayScale });
    expect(open.phase).toBe("open");
    expect(open.screen).toEqual(expected.reply);
    expect(open.session?.id).toBe("web-1");
  });

  it("answers a wrong service code with only the notice", () => {
    const idle = initialDial("broken", DEFAULT_BANK_CONFIG);
    const next = sendOnly(idle, "*123#", 1000);
    expect(next.notice).toBe("Dial *919# to start.");
    expect(next.phase).toBe("idle");
    expect(next.session).toBeNull();
    expect(next.pending).toBeNull();
    expect(next.screen).toBeNull();
    expect(next.sessionCount).toBe(0);
    expect(next.ledger).toBe(idle.ledger);
  });

  it("rejects a reply containing * before the Engine is called", () => {
    const open = dialTo("fixed", []);
    const next = sendOnly(open, "1*2", 9000);
    expect(next.notice).toBe("The * key can't be sent in a reply.");
    expect(next.phase).toBe("open");
    expect(next.pending).toBeNull();
    expect(next.screen).toBe(open.screen);
    expect(next.session?.inputs).toEqual([]);
    expect(next.ledger).toBe(open.ledger);
    expect(next.typed).toBe("");
  });
});

describe("Dial tab send paths", () => {
  it("broken mode goes through bank, branch and account type, waits on the PIN reply and echoes the PIN", () => {
    const atPin = dialTo("broken", ["2", "1", "1", "1", "0000000001", "5000"]);
    expect(atPin.session?.inputs).toEqual(["2", "1", "1", "1", "0000000001", "5000"]);
    const screens = [
      dialTo("broken", ["2"]).screen?.screenText,
      dialTo("broken", ["2", "1"]).screen?.screenText,
      dialTo("broken", ["2", "1", "1"]).screen?.screenText,
    ];
    expect(screens[0]).toContain("Select bank");
    expect(screens[1]).toContain("Select branch");
    expect(screens[2]).toContain("Select account type");
    expect(atPin.screen?.screenText).toContain("PIN");

    const sentAt = 20_000;
    const waiting = sendOnly(atPin, PIN, sentAt);
    expect(waiting.phase).toBe("waiting");
    expect(waiting.pending?.revealAtMs).toBe(
      sentAt + DEFAULT_BANK_CONFIG.slowDelayMs * UI_CONFIG.dial.serverDelayScale,
    );
    // The debit is already in the ledger while the reply is still on its way.
    expect(waiting.ledger.debits).toHaveLength(1);
    expect(waiting.ledger.debits[0]?.amountNaira).toBe(5000);
    expect(balanceOf(waiting)).toBe(DEFAULT_BANK_CONFIG.startingBalanceNaira - 5000);

    // Too early: nothing is shown yet.
    expect(step(waiting, { type: "reveal", nowMs: sentAt + DEFAULT_BANK_CONFIG.slowDelayMs - 1 })).toBe(waiting);

    const done = step(waiting, { type: "reveal", nowMs: waiting.pending?.revealAtMs ?? 0 });
    expect(done.phase).toBe("closed");
    expect(done.closedBy).toBe("end");
    expect(done.screen?.kind).toBe("END");
    expect(done.screen?.screenText).toContain(`PIN ${PIN}`);
    expect(done.lastReplyMs).toBe(DEFAULT_BANK_CONFIG.slowDelayMs);
  });

  it("fixed mode shows the amount and the payee before the PIN prompt", () => {
    const confirm = dialTo("fixed", ["2", "0000000001", "5000"]);
    const text = confirm.screen?.screenText ?? "";
    expect(text).toContain(formatNaira(5000));
    expect(text).toContain("ADA OKAFOR");

    const atPin = checkedTurn(confirm, "1", 10_000);
    expect(atPin.screen?.screenText).toContain("PIN");
    const done = checkedTurn(atPin, PIN, 11_000);
    expect(done.screen?.kind).toBe("END");
    expect(done.screen?.screenText).not.toContain(PIN);
    expect(done.ledger.debits).toHaveLength(1);
  });
});

describe("Dial tab waiting, expiry and mode switch", () => {
  const sentAt = 30_000;
  const atPin = dialTo("broken", ["2", "1", "1", "1", "0000000001", "5000"]);
  // Session start time is the dial's `nowMs`, 1000.
  const startedAt = 1000;

  it("expires the session past the lifetime, drops the pending reply and keeps the debit", () => {
    const waiting = sendOnly(atPin, PIN, sentAt);
    const lifetime = DEFAULT_BANK_CONFIG.sessionLifetimeMs;
    expect(waiting.session?.startedAtMs).toBe(startedAt);

    // Exactly at the lifetime is not yet past it.
    expect(step(waiting, { type: "tick", nowMs: startedAt + lifetime })).toBe(waiting);

    const expired = step(waiting, { type: "tick", nowMs: startedAt + lifetime + 1 });
    expect(expired.phase).toBe("closed");
    expect(expired.closedBy).toBe("expired");
    expect(expired.pending).toBeNull();
    expect(expired.ledger).toBe(waiting.ledger);
    expect(expired.ledger.debits).toHaveLength(1);
    // The dropped reply never reaches the screen.
    expect(expired.screen).toBe(atPin.screen);
    expect(step(expired, { type: "reveal", nowMs: startedAt + lifetime + 60_000 })).toBe(expired);
  });

  it("ignores keys and Call while a reply is pending", () => {
    const waiting = sendOnly(atPin, PIN, sentAt);
    expect(step(waiting, { type: "key", key: "5" })).toBe(waiting);
    expect(step(waiting, { type: "send", nowMs: sentAt + 1 })).toBe(waiting);
    expect(step(waiting, { type: "tick", nowMs: sentAt + 1 })).toBe(waiting);
  });

  it("ends the session on a mode switch and keeps the ledger", () => {
    const waiting = sendOnly(atPin, PIN, sentAt);
    const switched = step(waiting, { type: "mode", mode: "fixed" });
    expect(switched.mode).toBe("fixed");
    expect(switched.phase).toBe("idle");
    expect(switched.session).toBeNull();
    expect(switched.pending).toBeNull();
    expect(switched.screen).toBeNull();
    expect(switched.ledger).toBe(waiting.ledger);
    expect(switched.ledger.debits).toHaveLength(1);

    // A later session in the other mode runs on that same ledger.
    const again = checkedTurn(switched, CODE, 40_000);
    expect(again.ledger.debits).toHaveLength(1);
    expect(again.session?.id).toBe("web-2");
  });
});

// Random events with a non-decreasing clock. `dial` expands to the service code
// and Call, so the walk reaches open sessions often.
type Move =
  | { readonly kind: "key"; readonly key: DtmfKey }
  | { readonly kind: "clear" | "send" | "reveal" | "tick" | "hang_up" | "dial" }
  | { readonly kind: "mode"; readonly mode: BankMode };

const keyArb: fc.Arbitrary<DtmfKey> = fc.constantFrom<DtmfKey>("0", "1", "2", "3", "4", "5", "6", "7", "8", "9", "*", "#");

const moveArb: fc.Arbitrary<{ move: Move; dtMs: number }> = fc.record({
  move: fc.oneof(
    { weight: 6, arbitrary: keyArb.map((key): Move => ({ kind: "key", key })) },
    { weight: 4, arbitrary: fc.constantFrom<Move>({ kind: "send" }, { kind: "reveal" }, { kind: "dial" }) },
    { weight: 2, arbitrary: fc.constantFrom<Move>({ kind: "clear" }, { kind: "hang_up" }, { kind: "tick" }) },
    { weight: 1, arbitrary: fc.constantFrom<BankMode>("broken", "fixed").map((mode): Move => ({ kind: "mode", mode })) },
  ),
  dtMs: fc.oneof(fc.integer({ min: 0, max: 2000 }), fc.integer({ min: 0, max: 100_000 })),
});

describe("Dial tab properties", () => {
  // Feature: brick-phone-ui, Property 14: The Dial tab shows the engine's replies
  // **Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9**
  it("shows the Engine's reply for the same mode, text and ledger on every revealed screen", () => {
    const inputArb = fc.oneof(
      { weight: 4, arbitrary: fc.constantFrom("0", "1", "2", "3", "0000000001", "0000000002", "5000", "250", PIN) },
      { weight: 1, arbitrary: fc.stringMatching(/^[0-9]{1,10}$/) },
    );
    fc.assert(
      fc.property(fc.constantFrom<BankMode>("broken", "fixed"), fc.array(inputArb, { maxLength: 8 }), (mode, inputs) => {
        let state = checkedTurn(initialDial(mode, DEFAULT_BANK_CONFIG), CODE, 1000);
        for (const [i, typed] of inputs.entries()) {
          if (state.phase !== "open") break;
          const prev = state;
          state = checkedTurn(state, typed, 2000 + i * 1000);
          assertInvariants(prev, state);
        }
      }),
      RUNS,
    );
  });

  // Feature: brick-phone-ui, Property 14: The Dial tab shows the engine's replies
  // **Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9**
  it("keeps the Dial invariants through any event sequence and calls the Engine only on send", () => {
    fc.assert(
      fc.property(fc.constantFrom<BankMode>("broken", "fixed"), fc.array(moveArb, { maxLength: 60 }), (mode, moves) => {
        let state = initialDial(mode, DEFAULT_BANK_CONFIG);
        let nowMs = 0;
        for (const { move, dtMs } of moves) {
          nowMs += dtMs;
          const events: DialEvent[] =
            move.kind === "key"
              ? [{ type: "key", key: move.key }]
              : move.kind === "mode"
                ? [{ type: "mode", mode: move.mode }]
                : move.kind === "dial"
                  ? [
                      { type: "key", key: "*" },
                      { type: "key", key: "9" },
                      { type: "key", key: "1" },
                      { type: "key", key: "9" },
                      { type: "key", key: "#" },
                      { type: "send", nowMs },
                    ]
                  : move.kind === "clear" || move.kind === "hang_up"
                    ? [{ type: move.kind }]
                    : [{ type: move.kind, nowMs }];
          for (const event of events) {
            const prev = state;
            state = step(prev, event);
            assertInvariants(prev, state);
            if (event.type !== "send") {
              // Only `send` talks to the Engine, so only `send` can change the ledger or start a reply.
              expect(state.ledger).toBe(prev.ledger);
              expect(state.sessionCount).toBe(prev.sessionCount);
              // A reply is never created outside `send`: pending is dropped or the same object.
              if (state.pending !== null) expect(state.pending).toBe(prev.pending);
            }
            if (event.type === "mode") {
              expect(state.phase).toBe("idle");
              expect(state.session).toBeNull();
            }
          }
        }
      }),
      RUNS,
    );
  });
});
