import { pageCount } from "@ghost-callers/phone";
import type { HumanProfile, LargeTextMode, NetworkProfile, StepRecord } from "@ghost-callers/phone";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { UI_CONFIG } from "../config.js";
import { lcdTextArb } from "../testing/arbitraries.js";
import { lcdLayout, pageLines, wrapLines } from "./lcd.js";
import { signalBars } from "./signal.js";

const BASE_HUMAN: HumanProfile = { readingWpm: 120, keypressSeconds: 1 };

const CHIDI_MODE: LargeTextMode = { charsPerLine: 12, linesPerPage: 4, scrollSeconds: 2.5 };

const CHIDI_HUMAN: HumanProfile = { ...BASE_HUMAN, largeTextMode: CHIDI_MODE };

const CHIDI_SCREEN = "Enter recipient account number (10 digits)\n0. Back";

describe("lcdLayout", () => {
  it("uses the UI_Config defaults when the persona has no largeTextMode", () => {
    expect(lcdLayout(BASE_HUMAN, UI_CONFIG.lcd)).toEqual({
      charsPerLine: UI_CONFIG.lcd.charsPerLine,
      linesPerPage: UI_CONFIG.lcd.linesPerPage,
      largeText: false,
    });
  });

  it("uses the UI_Config defaults when there is no human profile", () => {
    expect(lcdLayout(undefined, UI_CONFIG.lcd)).toEqual({
      charsPerLine: UI_CONFIG.lcd.charsPerLine,
      linesPerPage: UI_CONFIG.lcd.linesPerPage,
      largeText: false,
    });
  });

  it("takes the geometry from largeTextMode when present", () => {
    expect(lcdLayout(CHIDI_HUMAN, UI_CONFIG.lcd)).toEqual({
      charsPerLine: 12,
      linesPerPage: 4,
      largeText: true,
    });
  });
});

describe("Chidi example", () => {
  const layout = lcdLayout(CHIDI_HUMAN, UI_CONFIG.lcd);
  const lines = wrapLines(CHIDI_SCREEN, layout.charsPerLine);

  it("wraps the recipient prompt into the six listed lines", () => {
    expect(lines).toEqual([
      "Enter",
      "recipient",
      "account",
      "number (10",
      "digits)",
      "0. Back",
    ]);
  });

  it("takes 2 pages at 4 lines per page, as pageCount says", () => {
    expect(Math.max(Math.ceil(lines.length / layout.linesPerPage), 1)).toBe(2);
    expect(pageCount(CHIDI_SCREEN, CHIDI_MODE)).toBe(2);
    expect(pageLines(lines, layout.linesPerPage, 0)).toEqual([
      "Enter",
      "recipient",
      "account",
      "number (10",
    ]);
    expect(pageLines(lines, layout.linesPerPage, 1)).toEqual(["digits)", "0. Back"]);
  });
});

describe("pageLines", () => {
  const lines = ["a", "b", "c", "d", "e", "f"];

  it("clamps a page below 0 to the first page", () => {
    expect(pageLines(lines, 4, -1)).toEqual(["a", "b", "c", "d"]);
    expect(pageLines(lines, 4, -100)).toEqual(["a", "b", "c", "d"]);
  });

  it("clamps a page past the end to the last page", () => {
    expect(pageLines(lines, 4, 2)).toEqual(["e", "f"]);
    expect(pageLines(lines, 4, 99)).toEqual(["e", "f"]);
  });

  it("returns no lines for empty input", () => {
    expect(pageLines([], 4, 3)).toEqual([]);
  });
});

describe("wrapLines properties", () => {
  const PROPERTY_PARAMS = { seed: 919, numRuns: 100 } as const;
  const stripBlanks = (s: string): string => s.replace(/[ \n]/g, "");

  // Feature: brick-phone-ui, Property 5: LCD pages agree with the simulator
  // **Validates: Requirements 11.3**
  it("fits every line, keeps character order and pages as pageCount does", () => {
    fc.assert(
      fc.property(lcdTextArb, ({ text, charsPerLine, linesPerPage }) => {
        const lines = wrapLines(text, charsPerLine);

        for (const line of lines) expect(line.length).toBeLessThanOrEqual(charsPerLine);
        expect(stripBlanks(lines.join("\n"))).toBe(stripBlanks(text));
        expect(Math.max(Math.ceil(lines.length / linesPerPage), 1)).toBe(
          pageCount(text, { charsPerLine, linesPerPage, scrollSeconds: 0 }),
        );
      }),
      PROPERTY_PARAMS,
    );
  });
});

describe("signalBars", () => {
  const PROPERTY_PARAMS = { seed: 919, numRuns: 100 } as const;
  const MAX_BARS = UI_CONFIG.signal.maxBars;
  const PROFILE: Pick<NetworkProfile, "latencyMs" | "jitterMs"> = { latencyMs: 800, jitterMs: 400 };

  const record = (networkMs: number, dropped = false): Pick<StepRecord, "dropped" | "networkMs"> => ({
    dropped,
    networkMs,
  });

  const profileArb = fc.record({
    latencyMs: fc.integer({ min: 0, max: 5000 }),
    jitterMs: fc.integer({ min: 1, max: 5000 }),
  });
  const maxBarsArb = fc.integer({ min: 1, max: 8 });
  const networkMsArb = fc.integer({ min: 0, max: 30000 });

  it("returns 0 for a dropped record, whatever its network time", () => {
    expect(signalBars(record(0, true), PROFILE, MAX_BARS)).toBe(0);
    expect(signalBars(record(PROFILE.latencyMs, true), PROFILE, MAX_BARS)).toBe(0);
    expect(signalBars(record(99999, true), PROFILE, MAX_BARS)).toBe(0);
  });

  it("shows full bars at and below the profile latency", () => {
    expect(signalBars(record(0), PROFILE, MAX_BARS)).toBe(MAX_BARS);
    expect(signalBars(record(PROFILE.latencyMs - 1), PROFILE, MAX_BARS)).toBe(MAX_BARS);
    expect(signalBars(record(PROFILE.latencyMs), PROFILE, MAX_BARS)).toBe(MAX_BARS);
  });

  it("shows 1 bar at latencyMs + jitterMs and beyond", () => {
    expect(signalBars(record(PROFILE.latencyMs + PROFILE.jitterMs), PROFILE, MAX_BARS)).toBe(1);
    expect(signalBars(record(PROFILE.latencyMs + 10 * PROFILE.jitterMs), PROFILE, MAX_BARS)).toBe(1);
  });

  it("falls through the middle bars between latency and latency + jitter", () => {
    const bars = signalBars(record(PROFILE.latencyMs + PROFILE.jitterMs / 2), PROFILE, MAX_BARS);
    expect(bars).toBeGreaterThan(1);
    expect(bars).toBeLessThan(MAX_BARS);
  });

  it("shows full bars at any network time when jitterMs is 0", () => {
    const flat = { latencyMs: 800, jitterMs: 0 };
    expect(signalBars(record(0), flat, MAX_BARS)).toBe(MAX_BARS);
    expect(signalBars(record(5000), flat, MAX_BARS)).toBe(MAX_BARS);
  });

  // Feature: brick-phone-ui, Property 8: Signal bars show drops
  // **Validates: Requirements 13.1, 13.2**
  it("is 0 exactly for a dropped record and otherwise within 1..maxBars", () => {
    fc.assert(
      fc.property(profileArb, maxBarsArb, networkMsArb, fc.boolean(), (profile, maxBars, networkMs, dropped) => {
        const bars = signalBars(record(networkMs, dropped), profile, maxBars);
        if (dropped) {
          expect(bars).toBe(0);
        } else {
          expect(bars).toBeGreaterThanOrEqual(1);
          expect(bars).toBeLessThanOrEqual(maxBars);
        }
      }),
      PROPERTY_PARAMS,
    );
  });

  // Feature: brick-phone-ui, Property 8: Signal bars show drops
  // **Validates: Requirements 13.1, 13.2**
  it("shows full bars at or below latency and 1 bar at latency + jitter", () => {
    fc.assert(
      fc.property(profileArb, maxBarsArb, fc.nat({ max: 5000 }), (profile, maxBars, below) => {
        const atOrBelow = Math.max(0, profile.latencyMs - below);
        expect(signalBars(record(atOrBelow), profile, maxBars)).toBe(maxBars);
        expect(signalBars(record(profile.latencyMs + profile.jitterMs), profile, maxBars)).toBe(1);
      }),
      PROPERTY_PARAMS,
    );
  });

  // Feature: brick-phone-ui, Property 8: Signal bars show drops
  // **Validates: Requirements 13.1, 13.2**
  it("never shows more bars for a larger networkMs on the same profile", () => {
    fc.assert(
      fc.property(profileArb, maxBarsArb, networkMsArb, networkMsArb, (profile, maxBars, a, b) => {
        const shorter = Math.min(a, b);
        const longer = Math.max(a, b);
        expect(signalBars(record(longer), profile, maxBars)).toBeLessThanOrEqual(
          signalBars(record(shorter), profile, maxBars),
        );
      }),
      PROPERTY_PARAMS,
    );
  });

  // Feature: brick-phone-ui, Property 8: Signal bars show drops
  // **Validates: Requirements 13.1, 13.2**
  it("shows full bars for any non-dropped record when jitterMs is 0", () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 5000 }), maxBarsArb, networkMsArb, (latencyMs, maxBars, networkMs) => {
        expect(signalBars(record(networkMs), { latencyMs, jitterMs: 0 }, maxBars)).toBe(maxBars);
      }),
      PROPERTY_PARAMS,
    );
  });
});
