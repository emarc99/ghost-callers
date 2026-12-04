import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { RunReport } from "@ghost-callers/report";
import { UI_CONFIG } from "../config.js";
import { evpBands, runEvp, stepSignal } from "./evp.js";
import type { EvpStep } from "./evp.js";

const readReport = (name: string): RunReport =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../runs/fixtures/${name}`, import.meta.url)), "utf8")) as RunReport;

const BROKEN = readReport("broken-mama-ngozi.json");
const FIXED = readReport("fixed-mama-ngozi.json");
const BANDS = UI_CONFIG.evp.bands;

describe("runEvp on the committed fixtures", () => {
  it("is flat at 0.0 on the fixed run, which has no proven haunting", () => {
    expect(FIXED.verdicts.some((v) => v.verdict === "haunting")).toBe(false);
    const evp = runEvp(FIXED, BANDS);
    expect(evp.total).toBe(0);
    expect(evp.receipts).toBe(0);
    expect(evp.bands).toHaveLength(BANDS);
    expect(evp.bands.every((band) => band.signal === 0 && band.level === 0)).toBe(true);
    expect(evp.total.toFixed(1)).toBe("0.0");
  });

  it("counts each distinct proven receipt once, at its measured step, weighted by measured reply stress", () => {
    const evp = runEvp(BROKEN, BANDS);
    const ids = new Set(BROKEN.verdicts.flatMap((v) => (v.verdict === "haunting" ? v.evidence.map((e) => e.id) : [])));
    expect(ids.size).toBeGreaterThan(0);
    expect(evp.receipts).toBe(ids.size);

    // Recomputed here from the raw run, without the module's helpers.
    let expected = 0;
    for (const id of ids) {
      const item = BROKEN.evidence.find((e) => e.id === id);
      const record = item === undefined ? undefined : BROKEN.trace.steps[item.stepIndex]?.record;
      if (record === undefined) throw new Error(`no step for ${id}`);
      expected += 1 + Math.min(1, (record.networkMs + record.serverMs) / evp.deadlineMs);
    }
    expect(evp.total).toBeCloseTo(expected, 10);
    expect(evp.deadlineMs).toBe(10_000);
    expect(evp.steps).toBe(BROKEN.trace.steps.length);
    expect(Math.max(...evp.bands.map((band) => band.level))).toBe(1);
  });

  it("splits each bar into proven receipts and the reply-stress weight measured at those steps", () => {
    const evp = runEvp(BROKEN, BANDS);
    expect(evp.bands.reduce((sum, band) => sum + band.receipts, 0)).toBeGreaterThanOrEqual(evp.receipts);
    // The slow-reply receipt sits on a step whose reply passed the deadline, so its band is half amber.
    const slow = BROKEN.evidence.find((e) => e.kind === "slow_reply");
    if (slow === undefined) throw new Error("the broken fixture has no slow_reply evidence");
    const band = evp.bands.find((b) => b.firstStep <= slow.stepIndex && slow.stepIndex <= b.lastStep);
    expect(band?.strain).toBeGreaterThan(0);
    expect(band?.strain).toBeCloseTo(band?.receipts ?? 0, 9);
  });

  it("never lets a whisper add signal", () => {
    const whispersOnly: RunReport = { ...BROKEN, verdicts: BROKEN.verdicts.filter((v) => v.verdict === "whisper") };
    const evp = runEvp(whispersOnly, BANDS);
    expect(evp.total).toBe(0);
    expect(evp.bands.every((band) => band.level === 0)).toBe(true);
  });
});

describe("stepSignal", () => {
  it("is receipts x (1 + stress), silent without receipts, with stress clamped to 0..1", () => {
    expect(stepSignal({ receipts: 0, stress: 1 })).toBe(0);
    expect(stepSignal({ receipts: 2, stress: 0.5 })).toBe(3);
    expect(stepSignal({ receipts: 1, stress: 9 })).toBe(2);
    expect(stepSignal({ receipts: 1, stress: -3 })).toBe(1);
    expect(stepSignal({ receipts: Number.NaN, stress: 0.5 })).toBe(0);
  });
});

const stepArb: fc.Arbitrary<EvpStep> = fc.record({
  receipts: fc.nat({ max: 4 }),
  stress: fc.double({ min: 0, max: 1, noNaN: true }),
});

describe("evpBands", () => {
  it("has no steps: every band is empty and flat", () => {
    const spectrum = evpBands([], 12);
    expect(spectrum.bands).toHaveLength(12);
    expect(spectrum.bands.every((band) => band.firstStep === -1 && band.level === 0)).toBe(true);
    expect(spectrum.total).toBe(0);
  });

  it("Property: bands, levels and the total are read from the steps alone", () => {
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 40 }), fc.integer({ min: 1, max: 20 }), (steps, bandCount) => {
        const spectrum = evpBands(steps, bandCount);
        const total = steps.reduce((sum, step) => sum + stepSignal(step), 0);
        expect(spectrum.bands).toHaveLength(bandCount);
        expect(spectrum.total).toBeCloseTo(total, 9);
        expect(spectrum.receipts).toBe(steps.reduce((sum, step) => sum + step.receipts, 0));
        for (const band of spectrum.bands) {
          expect(band.level).toBeGreaterThanOrEqual(0);
          expect(band.level).toBeLessThanOrEqual(1);
          // The crimson and amber segments add up to the bar, and amber never outweighs crimson.
          expect(band.signal).toBeCloseTo(band.receipts + band.strain, 9);
          expect(band.strain).toBeGreaterThanOrEqual(0);
          expect(band.strain).toBeLessThanOrEqual(band.receipts + 1e-9);
        }
        // Flat exactly when no step has a proven receipt.
        const silent = steps.every((step) => step.receipts === 0);
        expect(spectrum.total === 0).toBe(silent);
        if (!silent) expect(Math.max(...spectrum.bands.map((band) => band.level))).toBe(1);

        const n = steps.length;
        if (n >= bandCount) {
          // A partition in call order: contiguous, covering every step once, summing to the total.
          let next = 0;
          for (const band of spectrum.bands) {
            expect(band.firstStep).toBe(next);
            expect(band.lastStep).toBeGreaterThanOrEqual(band.firstStep);
            next = band.lastStep + 1;
          }
          expect(next).toBe(n);
          expect(spectrum.bands.reduce((sum, band) => sum + band.signal, 0)).toBeCloseTo(total, 9);
        } else if (n > 0) {
          // Fewer steps than bands: each band shows one step, in order, and every step shows.
          const shown = spectrum.bands.map((band) => {
            expect(band.lastStep).toBe(band.firstStep);
            return band.firstStep;
          });
          expect([...shown].sort((a, b) => a - b)).toEqual(shown);
          expect(new Set(shown).size).toBe(n);
        }
      }),
      { seed: 919, numRuns: 200 },
    );
  });
});
