import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { DEFAULT_BANK_CONFIG } from "@ghost-callers/haunted-bank/engine";
import type { BankMode, Debit, LedgerState } from "@ghost-callers/haunted-bank/engine";
import { PROTOCOL_CONFIG_METADATA } from "@ghost-callers/protocol";
import { Contours } from "../Contours.js";
import { isDtmfKey } from "../audio/dtmf.js";
import { useSound } from "../audio/SoundContext.js";
import { UI_CONFIG } from "../config.js";
import { Phone } from "../phone/Phone.js";
import type { LcdView, PhoneKey, PulseView } from "../phone/Phone.js";
import { lcdLayout } from "../phone/lcd.js";
import { STATUS_LABELS, uiNaira } from "../text.js";
import { dialReducer, initialDial } from "./dial.js";
import type { DialEnv, DialEvent, DialState } from "./dial.js";

const ENV: DialEnv = { bank: DEFAULT_BANK_CONFIG, ui: UI_CONFIG };

const reducer = (state: DialState, event: DialEvent): DialState => dialReducer(state, event, ENV);

/** The LCD hint before anything is dialled. */
export const DIAL_IDLE_HINT = `Dial ${UI_CONFIG.serviceCode}`;
export const DIAL_WAITING_LABEL = "Please wait...";
export const DIAL_HANGUP_LABEL = "CALL ENDED";
export const DIAL_PIN_HINT = "Use any 4 digits. Never enter a real PIN.";

const MODE_LABELS: Readonly<Record<BankMode, string>> = { broken: "Broken", fixed: "Fixed" };

/** The dial event a phone key stands for. Scroll keys page the LCD inside the Phone and give null. */
export function dialEventFor(key: PhoneKey, nowMs: number): DialEvent | null {
  if (isDtmfKey(key)) return { type: "key", key };
  switch (key) {
    case "call":
      return { type: "send", nowMs };
    case "clear":
      return { type: "clear" };
    case "end":
      return { type: "hang_up" };
    case "up":
    case "down":
      return null;
  }
}

/** What the LCD shows: the Engine's reply as it came, never rewritten. */
export function dialLcd(state: DialState): LcdView {
  const typed = state.phase === "waiting" ? null : state.typed;
  if (state.phase === "waiting") return { kind: "status", label: DIAL_WAITING_LABEL, typed };
  if (state.phase === "closed" && state.closedBy === "expired") {
    return { kind: "status", label: STATUS_LABELS.expired, typed };
  }
  if (state.screen !== null) {
    return { kind: "screen", text: state.screen.screenText, replyKind: state.screen.kind, typed };
  }
  if (state.phase === "closed") return { kind: "status", label: DIAL_HANGUP_LABEL, typed };
  return { kind: "idle", hint: DIAL_IDLE_HINT, typed };
}

/**
 * The Session Pulse of the Dial tab. It drains from the session start while the
 * phase is `open` or `waiting`, rests after an END reply or a hang-up, and
 * flatlines when the session expired. `nowMs` is the last clock reading the tab took.
 */
export function dialPulse(state: DialState, nowMs: number, lifetimeMs: number): PulseView {
  const assumed = PROTOCOL_CONFIG_METADATA.assumptions.includes("sessionLifetimeMs");
  const clamp = (ms: number): number => Math.min(Math.max(ms, 0), lifetimeMs);
  if (state.session === null || state.phase === "idle") {
    return { state: "idle", remainingMs: lifetimeMs, lifetimeMs, assumed };
  }
  const remaining = clamp(lifetimeMs - (nowMs - state.session.startedAtMs));
  if (state.phase === "closed" && state.closedBy === "expired") {
    return { state: "flatline", remainingMs: 0, lifetimeMs, assumed };
  }
  return {
    state: state.phase === "closed" ? "resting" : "beating",
    remainingMs: remaining,
    lifetimeMs,
    assumed,
  };
}

/** True once a session closed because its lifetime ran out. */
export function isExpired(state: DialState): boolean {
  return state.phase === "closed" && state.closedBy === "expired";
}

export interface LedgerRow {
  readonly id: string;
  /** `₦5,000` */
  readonly amount: string;
  readonly payee: string;
  readonly sessionId: string;
}

export interface LedgerView {
  /** `₦50,000`, or null when the number is not in the ledger. */
  readonly balance: string | null;
  readonly debits: readonly LedgerRow[];
}

/** The visitor's balance and debits, in `₦5,000` form. */
export function ledgerView(ledger: LedgerState, phoneNumber: string): LedgerView {
  const account = ledger.callers[phoneNumber];
  const rows = ledger.debits
    .filter((debit: Debit) => debit.phoneNumber === phoneNumber)
    .map((debit: Debit): LedgerRow => {
      const payee = ledger.payees.find((p) => p.accountNumber === debit.recipientAccount);
      return {
        id: debit.id,
        amount: uiNaira(debit.amountNaira),
        payee: payee === undefined ? debit.recipientAccount : `${payee.name} (${debit.recipientAccount})`,
        sessionId: debit.sessionId,
      };
    });
  return { balance: account === undefined ? null : uiNaira(account.balanceNaira), debits: rows };
}

/** The last reply's server time against the reply deadline. */
export function replyTimeLine(lastReplyMs: number | null, deadlineMs: number): string {
  if (lastReplyMs === null) return `No reply yet. The deadline is ${(deadlineMs / 1000).toFixed(0)} s.`;
  const seconds = (lastReplyMs / 1000).toFixed(1);
  const verdict = lastReplyMs > deadlineMs ? "late" : "on time";
  return `Last reply: ${seconds} s against the ${(deadlineMs / 1000).toFixed(0)} s deadline (${verdict}).`;
}

export interface DialTabProps {
  /** False while another tab shows: the timers stop and the keypad is not mounted. Defaults to true. */
  readonly active?: boolean;
}

export function DialTab({ active = true }: DialTabProps) {
  const { engine, withGesture } = useSound();
  const [state, rawDispatch] = useReducer(reducer, undefined, () => initialDial("broken", DEFAULT_BANK_CONFIG));
  // The last clock reading, so the pulse can draw. Read from performance.now() at each event.
  const [clock, setClock] = useState<number>(0);

  const dispatch = useCallback((event: DialEvent): void => {
    setClock(performance.now());
    rawDispatch(event);
  }, []);

  const pending = state.pending;
  const sessionActive = state.phase === "open" || state.phase === "waiting";

  // Reveal timer: one timeout while a reply is pending.
  useEffect(() => {
    if (!active || pending === null) return undefined;
    const delay = Math.max(pending.revealAtMs - performance.now(), 0);
    const id = setTimeout(() => {
      // A timeout may fire a hair early; never reveal before the due time.
      dispatch({ type: "reveal", nowMs: Math.max(performance.now(), pending.revealAtMs) });
    }, delay);
    return () => clearTimeout(id);
  }, [active, pending, dispatch]);

  // Pulse tick: while a session is active.
  useEffect(() => {
    if (!active || !sessionActive) return undefined;
    const id = setInterval(() => dispatch({ type: "tick", nowMs: performance.now() }), UI_CONFIG.dial.pulseTickMs);
    return () => clearInterval(id);
  }, [active, sessionActive, dispatch]);

  // Flatline Cue once, when a session expires.
  const wasExpired = useRef(false);
  const expired = isExpired(state);
  useEffect(() => {
    if (expired && !wasExpired.current && active) engine.play({ kind: "flatline" });
    wasExpired.current = expired;
  }, [expired, active, engine]);

  // Leaving the tab cuts sustained sound.
  useEffect(() => {
    if (!active) engine.stopAll();
  }, [active, engine]);

  const onKey = useCallback(
    (key: PhoneKey): void => {
      const event = dialEventFor(key, performance.now());
      if (event !== null) dispatch(event);
    },
    [dispatch],
  );

  const layout = useMemo(() => lcdLayout(undefined, UI_CONFIG.lcd), []);
  const lcd = dialLcd(state);
  const pulse = dialPulse(state, clock, DEFAULT_BANK_CONFIG.sessionLifetimeMs);
  const ledger = ledgerView(state.ledger, UI_CONFIG.dial.phoneNumber);
  const onMode = (mode: BankMode) => withGesture(() => dispatch({ type: "mode", mode }));

  return (
    <div className="dial">
      <div className="stage dial__stage">
        <Contours />
        <div className="stage__editorial dial__side">
          <div className="stage__intro">
            <h2 className="stage__headline">{`Dial ${UI_CONFIG.serviceCode} yourself.`}</h2>
            <p className="stage__lede">
              The Haunted Bank&apos;s menu runs right here in your browser. Press the keys and feel every planted bug,
              or switch to the fixed bank on the deck below.
            </p>
          </div>

          <div className="dial__panels">
            <section className="dial__panel" aria-label="How to dial">
              <h2 className="dial__title">How to dial</h2>
              <ol className="dial__steps">
                <li>{`Type ${UI_CONFIG.serviceCode} on the keypad and press Call.`}</li>
                <li>Type a menu number and press Call to answer each screen.</li>
                <li>Clear deletes a key, End hangs up, and the arrows scroll long screens.</li>
                <li>Your keyboard works too: digits, * and #, Enter, Backspace, Escape and the arrows.</li>
              </ol>
              <p className="dial__hint">{DIAL_PIN_HINT}</p>
            </section>

            <div className="dial__stack">
              <section className="dial__panel" aria-label="Test ledger">
                <h2 className="dial__title">Test ledger</h2>
                <p className="dial__line">{`Account ${UI_CONFIG.dial.phoneNumber}`}</p>
                <p className="dial__line">{`Balance: ${ledger.balance ?? "unknown"}`}</p>
                {ledger.debits.length === 0 ? (
                  <p className="dial__line">No debits yet.</p>
                ) : (
                  <ul className="dial__debits">
                    {ledger.debits.map((row) => (
                      <li key={row.id} className="dial__debit">
                        {`${row.id} ${row.amount} to ${row.payee} in ${row.sessionId}`}
                      </li>
                    ))}
                  </ul>
                )}
                <p className="dial__note">Synthetic accounts, held in this page only.</p>
              </section>

              <section className="dial__panel" aria-label="Last reply">
                <h2 className="dial__title">Last reply</h2>
                <p className="dial__line">{replyTimeLine(state.lastReplyMs, DEFAULT_BANK_CONFIG.replyDeadlineMs)}</p>
                <p className="dial__notice" role="status">
                  {state.notice ?? ""}
                </p>
              </section>
            </div>
          </div>
        </div>

        <div className="stage__studio">
          {active && (
            <Phone
              layout={layout}
              lcd={lcd}
              bars={UI_CONFIG.signal.maxBars}
              maxBars={UI_CONFIG.signal.maxBars}
              pulse={pulse}
              pulseTransitionMs={0}
              dead={isExpired(state)}
              stamp={null}
              press={null}
              autoPageMs={null}
              interactive
              onKey={onKey}
            />
          )}
        </div>
      </div>

      <div className="dial__deck">
        <section className="dial__panel dial__panel--deck" aria-label="Bank mode">
          <h2 className="deck__engrave">Bank mode</h2>
          <div className="replay__group" role="group" aria-label="Bank mode">
            {(["broken", "fixed"] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                className={`replay__button replay__button--${mode}`}
                aria-pressed={state.mode === mode}
                onClick={onMode(mode)}
              >
                {MODE_LABELS[mode]}
              </button>
            ))}
          </div>
          <p className="dial__note">Switching mode ends the call and keeps the ledger.</p>
        </section>
      </div>
    </div>
  );
}
