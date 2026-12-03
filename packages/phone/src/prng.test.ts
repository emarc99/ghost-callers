import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { createPrng, nextDraw } from "./prng.js";
import { arbSeed } from "./testing/arbitraries.js";

describe("createPrng", () => {
  it("accepts the boundary seeds", () => {
    expect(createPrng(0)).toEqual({ ok: true, value: { state: 0 } });
    expect(createPrng(4294967295)).toEqual({ ok: true, value: { state: 4294967295 } });
  });

  it.each([-1, 1.5, 2 ** 32, Number.NaN])("rejects seed %s with invalid_seed", (seed) => {
    const result = createPrng(seed);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_seed");
      expect(result.error.field).toBe("seed");
    }
  });
});

describe("nextDraw", () => {
  it("gives a known first draw for a fixed seed", () => {
    const created = createPrng(0);
    if (!created.ok) throw new Error("seed 0 must be valid");
    const { draw, next } = nextDraw(created.value);
    expect(draw).toBeCloseTo(0.26642920868471265, 12);
    expect(next).toEqual({ state: 1831565813 });
  });

  it("does not mutate its input", () => {
    const prng = { state: 42 };
    nextDraw(prng);
    expect(prng).toEqual({ state: 42 });
  });

  it("survives a JSON round trip of the state", () => {
    const created = createPrng(42);
    if (!created.ok) throw new Error("seed 42 must be valid");
    const first = nextDraw(created.value);
    const restored = JSON.parse(JSON.stringify(first.next)) as typeof first.next;
    expect(restored).toEqual(first.next);
    expect(nextDraw(restored)).toEqual(nextDraw(first.next));
  });
});

// Feature: simulated-phone, Property 1: Seeded draws are deterministic, bounded and JSON-safe
describe("Property 1: seeded draws are deterministic, bounded and JSON-safe", () => {
  /** Validates: Requirements 2.1, 2.2, 2.4, 2.5, 2.6 */
  it("holds for any seed and any number of draws", () => {
    fc.assert(
      fc.property(arbSeed, fc.integer({ min: 0, max: 200 }), (seed, n) => {
        const run = () => {
          const created = createPrng(seed);
          if (!created.ok) throw new Error("arbSeed must be valid");
          const start = created.value;
          const frozen = JSON.stringify(start);
          const draws: number[] = [];
          let current = start;
          for (let i = 0; i < n; i++) {
            const before = JSON.stringify(current);
            const step = nextDraw(current);
            expect(JSON.stringify(current)).toBe(before);
            expect(step.draw).toBeGreaterThanOrEqual(0);
            expect(step.draw).toBeLessThan(1);
            const restored = JSON.parse(JSON.stringify(step.next)) as typeof step.next;
            expect(restored).toEqual(step.next);
            draws.push(step.draw);
            current = restored;
          }
          expect(JSON.stringify(start)).toBe(frozen);
          return draws;
        };
        expect(run()).toEqual(run());
      }),
      { numRuns: 100, seed: 20260801 },
    );
  });
});
