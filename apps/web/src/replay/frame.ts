// What the phone and the thought panel show at one replay cursor. Pure: no DOM,
// clock or randomness. Every string that comes from the run goes through the
// PIN mask before it leaves this module.

import { DEFAULT_PROTOCOL_CONFIG, PROTOCOL_CONFIG_METADATA, resolveConfig } from "@ghost-callers/protocol";
import type { Ending, RunReport } from "@ghost-callers/report";
import type { StepRecord } from "@ghost-callers/phone";
import type { Cue } from "../audio/sound.js";
import type { UiConfig } from "../config.js";
import type { KeyPress } from "../phone/Phone.js";
import { signalBars } from "../phone/signal.js";
import type { LcdView, PulseView } from "../phone/views.js";
import { maskFor, statusLabel } from "../text.js";
import type { Beat } from "./timeline.js";

export type { LcdView, PulseView } from "../phone/views.js";

export interface ThoughtLine {
  /** -1 for the final hang-up thought. */
  readonly stepIndex: number;
  /** Masked input, the service code on dial and redial, or `hang up`. */
  readonly keys: string;
  /** Masked thought, as recorded. */
  readonly text: string;
}

export interface ReplayFrame {
  /** null when the cursor is -1. */
  readonly beat: Beat | null;
  /** Every string already masked. */
  readonly lcd: LcdView;
  /** Set on type Beats only. `id` is the Beat's index, so each type Beat is a new press. */
  readonly press: KeyPress | null;
  readonly bars: number;
  readonly pulse: PulseView;
  readonly thoughts: readonly ThoughtLine[];
  /** Set only on the last Beat; masked. */
  readonly ending: Ending | null;
  /** Last Beat and the ending is a tombstone. */
  readonly dead: boolean;
  /** Last Beat and the ending is exorcised; masked. */
  readonly stamp: string | null;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/** The same ending variant with each string field passed through `mask`. */
export function maskEnding(ending: Ending, mask: (text: string) => string): Ending {
  switch (ending.kind) {
    case "tombstone":
      return { kind: "tombstone", epitaph: mask(ending.epitaph) };
    case "exorcised":
      return { kind: "exorcised", stamp: mask(ending.stamp), restLine: mask(ending.restLine) };
    case "inconclusive":
      return { kind: "inconclusive", line: mask(ending.line) };
  }
}

function withTyped(lcd: LcdView, typed: string | null): LcdView {
  switch (lcd.kind) {
    case "idle":
      return { kind: "idle", hint: lcd.hint, typed };
    case "screen":
      return { kind: "screen", text: lcd.text, replyKind: lcd.replyKind, typed };
    case "status":
      return { kind: "status", label: lcd.label, typed };
  }
}

interface View {
  readonly lcd: LcdView;
  readonly bars: number;
  readonly pulse: PulseView;
}

export function frameAt(
  report: RunReport,
  timeline: readonly Beat[],
  cursor: number,
  ui: UiConfig,
): ReplayFrame {
  const { trace } = report;
  const mask = maskFor(trace);
  const resolved = resolveConfig(report.phoneConfig.protocol);
  const lifetimeMs = resolved.ok
    ? resolved.value.sessionLifetimeMs
    : DEFAULT_PROTOCOL_CONFIG.sessionLifetimeMs;
  const assumed = PROTOCOL_CONFIG_METADATA.assumptions.includes("sessionLifetimeMs");
  const idlePulse: PulseView = { state: "idle", remainingMs: lifetimeMs, lifetimeMs, assumed };

  const showView = (rec: StepRecord): View => ({
    lcd:
      rec.replyKind !== null
        ? { kind: "screen", text: mask(rec.screenText), replyKind: rec.replyKind, typed: null }
        : { kind: "status", label: statusLabel(rec.status), typed: null },
    bars: signalBars(rec, report.phoneConfig.network, ui.signal.maxBars),
    pulse: {
      state: rec.status === "open" ? "beating" : rec.status === "ended" ? "resting" : "flatline",
      remainingMs: clamp(lifetimeMs - rec.elapsedSessionMs, 0, lifetimeMs),
      lifetimeMs,
      assumed,
    },
  });

  const beat = cursor >= 0 ? timeline[cursor] : undefined;
  if (beat === undefined) {
    return {
      beat: null,
      lcd: { kind: "idle", hint: "Press Play", typed: null },
      press: null,
      bars: ui.signal.maxBars,
      pulse: idlePulse,
      thoughts: [],
      ending: null,
      dead: false,
      stamp: null,
    };
  }

  // Thoughts: one per type Beat up to the cursor whose step recorded a non-empty thought.
  const thoughts: ThoughtLine[] = [];
  for (let i = 0; i <= cursor; i++) {
    const b = timeline[i];
    if (b === undefined || b.kind !== "type") continue;
    const thought = trace.steps[b.stepIndex]?.thought;
    if (thought === null || thought === undefined || thought.trim() === "") continue;
    thoughts.push({ stepIndex: b.stepIndex, keys: mask(b.keys), text: mask(thought) });
  }
  const isLast = cursor === timeline.length - 1;
  if (isLast && trace.outcome === "hung_up" && trace.finalThought !== null && trace.finalThought.trim() !== "") {
    thoughts.push({ stepIndex: -1, keys: "hang up", text: mask(trace.finalThought) });
  }

  const rec = trace.steps[beat.stepIndex]?.record;
  const prev = trace.steps[beat.stepIndex - 1]?.record;
  const before: View =
    prev !== undefined
      ? showView(prev)
      : { lcd: { kind: "idle", hint: "", typed: null }, bars: ui.signal.maxBars, pulse: idlePulse };

  let view: View;
  let press: KeyPress | null = null;
  if (beat.kind === "show") {
    view = rec !== undefined ? showView(rec) : before;
  } else {
    const typed = mask(beat.keys);
    press = { id: cursor, keys: typed, masked: typed !== beat.keys, call: beat.call };
    view = beat.call
      ? { lcd: { kind: "idle", hint: "", typed }, bars: before.bars, pulse: idlePulse }
      : { ...before, lcd: withTyped(before.lcd, typed) };
  }

  const ending = isLast ? report.ending : null;
  const dead = ending?.kind === "tombstone";
  const pulse: PulseView = dead ? { ...view.pulse, state: "flatline" } : view.pulse;
  const maskedEnding = ending === null ? null : maskEnding(ending, mask);
  const stamp = maskedEnding?.kind === "exorcised" ? maskedEnding.stamp : null;
  return {
    beat,
    lcd: view.lcd,
    press,
    bars: view.bars,
    pulse,
    thoughts,
    ending: maskedEnding,
    dead,
    stamp,
  };
}

/**
 * Sound cues for the change from `previous` to `next`, at most one of each kind.
 * Key tones are not cues here: the Phone plays them as it lights keys.
 */
export function cuesFor(previous: ReplayFrame | null, next: ReplayFrame): readonly Cue[] {
  const cues: Cue[] = [];
  if (previous !== null && next.bars < previous.bars) cues.push({ kind: "static" });
  if (next.pulse.state === "flatline" && previous?.pulse.state !== "flatline") cues.push({ kind: "flatline" });
  if (next.stamp !== null && (previous?.stamp ?? null) === null) cues.push({ kind: "chime" });
  return cues;
}
