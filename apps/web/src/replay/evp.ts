// EVP Spectrum: where along the call the guard proved its hauntings, and how hard the line
// was straining there. Pure: no DOM, clock or randomness, and no number that is not read
// from the run.
//
// - A receipt is one distinct evidence item attached to a proven haunting. It sits on the
//   step the simulator measured it at (`stepIndex`).
// - Reply stress of a step is its measured network + server time over the run's reply
//   deadline, clamped to 0..1.
// - Signal of a step is receipts x (1 + reply stress) = receipts + strain, where strain is
//   receipts x reply stress. A slow stretch reads louder, but a step without a proven
//   receipt is always silent. A run with no proven haunting (every fixed-bank run in the
//   eval) is flat at 0.0.
// - The steps are folded into a fixed number of bands in call order. With at least as many
//   steps as bands each band sums its own run of steps; with fewer, each band shows the step
//   under it, so the shape stretches instead of leaving gaps.
// - Each band keeps its two parts apart, so the bar can draw the proven receipts (crimson)
//   and the reply-stress weight on top of them (amber) as two honest segments.

import { DEFAULT_PROTOCOL_CONFIG, resolveConfig } from "@ghost-callers/protocol";
import type { RunReport } from "@ghost-callers/report";

export interface EvpStep {
  /** Distinct proven-haunting evidence items measured at this step. */
  readonly receipts: number;
  /** Measured network + server time over the reply deadline, 0..1. */
  readonly stress: number;
}

export interface EvpBand {
  /** receipts + strain of the band. */
  readonly signal: number;
  /** Proven receipts measured in the band's steps. */
  readonly receipts: number;
  /** Sum of receipts x reply stress over the band's steps. */
  readonly strain: number;
  /** signal over the run's loudest band, 0..1; 0 when the run has no signal. */
  readonly level: number;
  /** First and last step the band covers; both -1 when the run has no steps. */
  readonly firstStep: number;
  readonly lastStep: number;
}

export interface EvpSpectrum {
  readonly bands: readonly EvpBand[];
  /** Sum of every step's signal, each step counted once. */
  readonly total: number;
  /** Sum of every step's receipts. */
  readonly receipts: number;
}

export interface RunEvp extends EvpSpectrum {
  /** The reply deadline the stress was measured against. */
  readonly deadlineMs: number;
  readonly steps: number;
}

const clamp01 = (value: number): number => (Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : 0);

const receiptsOf = (step: EvpStep): number =>
  Number.isFinite(step.receipts) ? Math.max(0, Math.trunc(step.receipts)) : 0;

/** receipts x reply stress; 0 for a step without receipts. */
export function stepStrain(step: EvpStep): number {
  return receiptsOf(step) * clamp01(step.stress);
}

/** receipts x (1 + stress); 0 for a step without receipts. */
export function stepSignal(step: EvpStep): number {
  return receiptsOf(step) * (1 + clamp01(step.stress));
}

/** Folds the steps into `bandCount` bands (at least 1). */
export function evpBands(steps: readonly EvpStep[], bandCount: number): EvpSpectrum {
  const count = Number.isFinite(bandCount) ? Math.max(1, Math.trunc(bandCount)) : 1;
  const n = steps.length;
  const ranges = Array.from({ length: count }, (_, b): readonly [number, number] => {
    if (n === 0) return [-1, -1];
    if (n >= count) return [Math.floor((b * n) / count), Math.floor(((b + 1) * n) / count) - 1];
    const step = Math.floor((b * n) / count);
    return [step, step];
  });
  const sumOver = ([first, last]: readonly [number, number], read: (step: EvpStep) => number): number => {
    let sum = 0;
    for (let i = first; i >= 0 && i <= last; i += 1) {
      const step = steps[i];
      if (step !== undefined) sum += read(step);
    }
    return sum;
  };
  const parts = ranges.map((range) => ({ receipts: sumOver(range, receiptsOf), strain: sumOver(range, stepStrain) }));
  const peak = Math.max(0, ...parts.map((part) => part.receipts + part.strain));
  return {
    bands: ranges.map(([firstStep, lastStep], b) => {
      const { receipts, strain } = parts[b] ?? { receipts: 0, strain: 0 };
      const signal = receipts + strain;
      return { signal, receipts, strain, level: peak > 0 ? signal / peak : 0, firstStep, lastStep };
    }),
    total: steps.reduce((sum, step) => sum + stepSignal(step), 0),
    receipts: steps.reduce((sum, step) => sum + receiptsOf(step), 0),
  };
}

/** The run's steps with their proven receipts and measured reply stress. */
export function evpSteps(report: RunReport): { readonly steps: readonly EvpStep[]; readonly deadlineMs: number } {
  const resolved = resolveConfig(report.phoneConfig.protocol);
  const deadlineMs = resolved.ok ? resolved.value.replyDeadlineMs : DEFAULT_PROTOCOL_CONFIG.replyDeadlineMs;
  const trace = report.trace.steps;
  const n = trace.length;
  const receipts = Array.from({ length: n }, () => 0);
  const seen = new Set<string>();
  for (const verdict of report.verdicts) {
    if (verdict.verdict !== "haunting") continue;
    for (const item of verdict.evidence) {
      if (seen.has(item.id) || n === 0) continue;
      seen.add(item.id);
      const at = Number.isInteger(item.stepIndex) ? Math.min(Math.max(item.stepIndex, 0), n - 1) : n - 1;
      receipts[at] = (receipts[at] ?? 0) + 1;
    }
  }
  const steps = trace.map((step, i): EvpStep => {
    const { networkMs, serverMs } = step.record;
    const ms = (Number.isFinite(networkMs) ? networkMs : 0) + (Number.isFinite(serverMs) ? serverMs : 0);
    return { receipts: receipts[i] ?? 0, stress: deadlineMs > 0 ? clamp01(ms / deadlineMs) : 0 };
  });
  return { steps, deadlineMs };
}

/** The EVP Spectrum of one run. */
export function runEvp(report: RunReport, bandCount: number): RunEvp {
  const { steps, deadlineMs } = evpSteps(report);
  return { ...evpBands(steps, bandCount), deadlineMs, steps: steps.length };
}
