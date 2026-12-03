import type { VisitTrace } from "@ghost-callers/callers";
import type { UiConfig } from "../config.js";

export type Beat =
  | {
      readonly kind: "type";
      readonly stepIndex: number;
      /** The service code for dial and redial; the recorded input for input steps (unmasked). */
      readonly keys: string;
      /** True for dial and redial. */
      readonly call: boolean;
    }
  | { readonly kind: "show"; readonly stepIndex: number };

/** A type Beat then a show Beat per step. */
export function buildTimeline(trace: VisitTrace, serviceCode: string): readonly Beat[] {
  const beats: Beat[] = [];
  for (const [i, step] of trace.steps.entries()) {
    const call = step.action.kind !== "input";
    const keys = step.action.kind === "input" ? step.action.input : serviceCode;
    beats.push({ kind: "type", stepIndex: i, keys, call });
    beats.push({ kind: "show", stepIndex: i });
  }
  return beats;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * How long a Beat lasts at 1x. A type Beat is the key time (at least `minBeatMs`)
 * plus the scaled network and server time, capped at `maxBeatMs`. A show Beat is
 * the next step's reading and typing time, clamped; the last one is `endBeatMs`.
 */
export function beatDurationMs(
  timeline: readonly Beat[],
  index: number,
  trace: VisitTrace,
  replay: UiConfig["replay"],
): number {
  const beat = timeline[index];
  if (beat === undefined) return replay.minBeatMs;
  if (beat.kind === "type") {
    const rec = trace.steps[beat.stepIndex]?.record;
    const keysMs = (beat.keys.length + (beat.call ? 1 : 0)) * replay.keyGapMs;
    const waitMs = Math.min(
      replay.maxBeatMs,
      Math.round(((rec?.networkMs ?? 0) + (rec?.serverMs ?? 0)) * replay.timeScale),
    );
    return Math.max(replay.minBeatMs, keysMs) + waitMs;
  }
  const next = trace.steps[beat.stepIndex + 1]?.record;
  if (next === undefined) return replay.endBeatMs;
  return clamp(Math.round(next.simulatedReadTypeMs * replay.timeScale), replay.minBeatMs, replay.maxBeatMs);
}
