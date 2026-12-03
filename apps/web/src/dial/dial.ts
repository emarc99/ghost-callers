// The Dial tab's state machine. A pure reducer over the haunted bank's engine:
// it reads no clock, rolls no dice and starts no timers. Time arrives in the
// events (`nowMs`), and the tab owns the reveal timeout and the tick interval.

import { handleUssdStep, seedLedger } from "@ghost-callers/haunted-bank/engine";
import type { BankConfig, BankMode, LedgerState } from "@ghost-callers/haunted-bank/engine";
import { serializeText } from "@ghost-callers/protocol";
import type { UssdReply } from "@ghost-callers/protocol";
import type { DtmfKey } from "../audio/dtmf.js";
import type { UiConfig } from "../config.js";

export interface DialSession {
  /** "web-1", "web-2", ... */
  readonly id: string;
  /** Inputs sent so far. Never contain "*". */
  readonly inputs: readonly string[];
  readonly startedAtMs: number;
}

export interface DialPending {
  readonly reply: UssdReply;
  readonly inputs: readonly string[];
  readonly revealAtMs: number;
  readonly serverDelayMs: number;
}

export interface DialState {
  readonly mode: BankMode;
  /** Seeded on start; kept across sessions and mode switches. */
  readonly ledger: LedgerState;
  readonly phase: "idle" | "waiting" | "open" | "closed";
  /** Keypad buffer, at most `maxTypedLength`. */
  readonly typed: string;
  readonly session: DialSession | null;
  /** Last revealed reply, verbatim from the engine. */
  readonly screen: UssdReply | null;
  readonly pending: DialPending | null;
  /** Local UI line, never a bank reply. */
  readonly notice: string | null;
  readonly closedBy: "end" | "expired" | "hang_up" | null;
  readonly sessionCount: number;
  readonly lastReplyMs: number | null;
}

export type DialEvent =
  | { readonly type: "key"; readonly key: DtmfKey }
  | { readonly type: "clear" }
  | { readonly type: "send"; readonly nowMs: number }
  | { readonly type: "reveal"; readonly nowMs: number }
  | { readonly type: "tick"; readonly nowMs: number }
  | { readonly type: "hang_up" }
  | { readonly type: "mode"; readonly mode: BankMode };

export interface DialEnv {
  readonly bank: BankConfig;
  readonly ui: UiConfig;
}

export function initialDial(mode: BankMode, bank: BankConfig): DialState {
  return {
    mode,
    ledger: seedLedger(bank),
    phase: "idle",
    typed: "",
    session: null,
    screen: null,
    pending: null,
    notice: null,
    closedBy: null,
    sessionCount: 0,
    lastReplyMs: null,
  };
}

export function dialReducer(state: DialState, event: DialEvent, env: DialEnv): DialState {
  const { bank, ui } = env;

  const request = (
    base: DialState,
    session: DialSession,
    inputs: readonly string[],
    text: string,
    nowMs: number,
  ): DialState => {
    const result = handleUssdStep({
      mode: base.mode,
      config: bank,
      phoneNumber: ui.dial.phoneNumber,
      sessionId: session.id,
      text,
      nowMs,
      ledger: base.ledger,
    });
    return {
      ...base,
      // The debit happens now, even if the reply is late or lost.
      ledger: result.ledger,
      phase: "waiting",
      pending: {
        reply: result.reply,
        inputs,
        serverDelayMs: result.serverDelayMs,
        revealAtMs: nowMs + result.serverDelayMs * ui.dial.serverDelayScale,
      },
    };
  };

  const toIdle = (s: DialState): DialState => ({
    ...s,
    phase: "idle",
    session: null,
    screen: null,
    pending: null,
    closedBy: null,
  });

  switch (event.type) {
    case "key": {
      if (state.phase === "waiting") return state;
      const base = state.phase === "closed" ? toIdle(state) : state;
      if (base.typed.length >= ui.dial.maxTypedLength) return base;
      return { ...base, typed: base.typed + event.key, notice: null };
    }
    case "clear":
      return { ...state, typed: state.typed.slice(0, -1), notice: null };
    case "send": {
      if (state.phase === "waiting") return state;
      if (state.phase === "idle" || state.phase === "closed") {
        if (state.typed !== ui.serviceCode) {
          return { ...state, typed: "", notice: `Dial ${ui.serviceCode} to start.` };
        }
        const n = state.sessionCount + 1;
        const session: DialSession = { id: `web-${n}`, inputs: [], startedAtMs: event.nowMs };
        return request(
          { ...toIdle(state), typed: "", notice: null, sessionCount: n, session },
          session,
          [],
          "",
          event.nowMs,
        );
      }
      if (state.typed === "" || state.session === null) return state;
      const inputs = [...state.session.inputs, state.typed];
      const text = serializeText(inputs);
      if (!text.ok) return { ...state, typed: "", notice: "The * key can't be sent in a reply." };
      return request({ ...state, typed: "", notice: null }, state.session, inputs, text.value, event.nowMs);
    }
    case "reveal": {
      if (state.pending === null || state.session === null || event.nowMs < state.pending.revealAtMs) {
        return state;
      }
      const { reply, inputs, serverDelayMs } = state.pending;
      const open = reply.kind === "CON";
      return {
        ...state,
        pending: null,
        screen: reply,
        session: { ...state.session, inputs },
        phase: open ? "open" : "closed",
        closedBy: open ? null : "end",
        lastReplyMs: serverDelayMs,
      };
    }
    case "tick": {
      if (state.session === null || (state.phase !== "open" && state.phase !== "waiting")) return state;
      if (event.nowMs - state.session.startedAtMs <= bank.sessionLifetimeMs) return state;
      // A late reply is lost; its debit stays in the ledger.
      return { ...state, phase: "closed", pending: null, closedBy: "expired" };
    }
    case "hang_up":
      if (state.phase === "open" || state.phase === "waiting") {
        return { ...state, phase: "closed", pending: null, closedBy: "hang_up", typed: "" };
      }
      return { ...(state.phase === "closed" ? toIdle(state) : state), typed: "", notice: null };
    case "mode":
      // Ends the session, keeps the ledger.
      return { ...toIdle(state), mode: event.mode, typed: "", notice: null };
  }
}
