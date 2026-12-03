import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  pageCount,
  readTypeTime,
  readingTime,
  resolveHumanProfile,
  scrollOverhead,
  typingTime,
  wordCount,
} from "./human.js";
import type { HumanProfile, LargeTextMode } from "./human.js";
import { arbInput, arbScreenText, arbValidHumanProfile } from "./testing/arbitraries.js";

const valid: HumanProfile = {
  readingWpm: 120,
  keypressSeconds: 1,
  largeTextMode: { charsPerLine: 10, linesPerPage: 2, scrollSeconds: 2 },
};

describe("wordCount", () => {
  it("is 0 for blank text", () => {
    expect(wordCount("")).toBe(0);
    expect(wordCount("  \n\t ")).toBe(0);
  });

  it("treats runs of whitespace as one separator", () => {
    expect(wordCount("  send   money \n now ")).toBe(3);
  });
});

describe("pageCount", () => {
  const mode: LargeTextMode = { charsPerLine: 10, linesPerPage: 2, scrollSeconds: 1 };

  it("is 1 for an empty screen", () => {
    expect(pageCount("", mode)).toBe(1);
  });

  it("does not add a page at an exact page boundary", () => {
    // Two full lines fill exactly one page.
    expect(pageCount("aaaaaaaaaa\nbbbbbbbbbb", mode)).toBe(1);
    // One more line starts a second page.
    expect(pageCount("aaaaaaaaaa\nbbbbbbbbbb\nc", mode)).toBe(2);
  });

  it("splits a word longer than charsPerLine over several lines", () => {
    // 25 chars at width 10 -> 3 lines -> 2 pages of 2 lines.
    expect(pageCount("a".repeat(25), mode)).toBe(2);
    // 20 chars -> exactly 2 lines -> 1 page.
    expect(pageCount("a".repeat(20), mode)).toBe(1);
  });
});

describe("resolveHumanProfile", () => {
  it("accepts a valid profile with and without largeTextMode", () => {
    expect(resolveHumanProfile(valid)).toEqual({ ok: true, value: valid });
    const plain: HumanProfile = { readingWpm: 200, keypressSeconds: 0 };
    expect(resolveHumanProfile(plain)).toEqual({ ok: true, value: plain });
  });

  const mode = valid.largeTextMode as LargeTextMode;
  it.each([
    ["readingWpm", { ...valid, readingWpm: 0 }],
    ["keypressSeconds", { ...valid, keypressSeconds: -1 }],
    ["charsPerLine", { ...valid, largeTextMode: { ...mode, charsPerLine: 0 } }],
    ["linesPerPage", { ...valid, largeTextMode: { ...mode, linesPerPage: 1.5 } }],
    ["scrollSeconds", { ...valid, largeTextMode: { ...mode, scrollSeconds: Number.NaN } }],
  ] as const)("names %s when only that field is broken", (field, profile) => {
    const result = resolveHumanProfile(profile);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_human_profile");
      expect(result.error.field).toBe(field);
    }
  });

  it("names the earliest broken field when several are broken", () => {
    const result = resolveHumanProfile({ ...valid, keypressSeconds: -1, readingWpm: -1 });
    expect(!result.ok && result.error.field).toBe("readingWpm");
  });
});

describe("readTypeTime properties", () => {
  // Feature: simulated-phone, Property 6: Read_Type_Time matches the timing formula and is never negative
  it("Property 6: equals reading + typing + scroll overhead and is a non-negative integer", () => {
    // **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.7**
    fc.assert(
      fc.property(arbScreenText, arbInput, arbValidHumanProfile, (screen, input, profile) => {
        const total = readTypeTime(screen, input, profile);
        const overhead = scrollOverhead(screen, profile);
        expect(total).toBe(
          readingTime(screen, profile) + typingTime(input, profile) + overhead,
        );
        if (profile.largeTextMode === undefined) expect(overhead).toBe(0);
        expect(Number.isInteger(total)).toBe(true);
        expect(total).toBeGreaterThanOrEqual(0);
      }),
      { numRuns: 100, seed: 20260601 },
    );
  });

  // Feature: simulated-phone, Property 7: Large-text mode never reads and types faster
  it("Property 7: largeTextMode never reads and types faster", () => {
    // **Validates: Requirements 4.8**
    fc.assert(
      fc.property(arbScreenText, arbInput, arbValidHumanProfile, (screen, input, profile) => {
        fc.pre(profile.largeTextMode !== undefined);
        const { largeTextMode: _mode, ...plain } = profile;
        expect(readTypeTime(screen, input, profile)).toBeGreaterThanOrEqual(
          readTypeTime(screen, input, plain),
        );
      }),
      { numRuns: 100, seed: 20260601 },
    );
  });
});
