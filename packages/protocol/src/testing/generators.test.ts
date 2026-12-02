// Sanity tests for the shared fast-check generators in generators.ts.
//
// Validates: Requirements 18.4, 18.5.
//
// Every property test in this package draws its inputs from these arbitraries,
// so one that quietly stopped producing what its comment promises (a lone
// surrogate, an astral character, an extension-table character, a phone number
// outside the synthetic range) would weaken those tests without failing any of
// them. Each arbitrary is sampled here with `fc.sample` and a fixed seed, which
// keeps the checks deterministic and offline, and gets two kinds of check: no
// sample breaks the arbitrary's contract, and the cases that matter do turn up.
// These are plain Vitest tests over fixed samples, not fast-check properties.
//
// Lone surrogates are judged twice. `hasLoneSurrogate` from generators.ts is a
// regex over UTF-16 code units. The second judge below walks the string with
// the engine's own iterator, which yields a valid pair as one astral code point
// and an unpaired surrogate as itself, so the regex is never the only judge.
// The GSM-7 checks read the same two sets as the generators; gsm7.test.ts is
// what pins those sets against the standard.

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import { isGsm7BasicCodePoint, isGsm7ExtensionCodePoint, isGsm7Text } from "../gsm7.js";
import {
  PLACEHOLDER_NETWORK_CODE,
  adversarialText,
  astralText,
  echoMarker,
  echoMarkerNumber,
  echoMarkerText,
  gsm7BasicText,
  gsm7Text,
  hasLoneSurrogate,
  invalidDuration,
  loneSurrogateText,
  outOfSetCodePoint,
  propertyParams,
  serviceCode,
  syntheticMsisdn,
  validDuration,
} from "./generators.js";

// ---------------------------------------------------------------------------
// Sampling
// ---------------------------------------------------------------------------

/** One fixed seed for every sample, so each run of this file sees the same values. */
const SEED = 1337;

/**
 * Samples drawn per arbitrary. It is far more than any "at least one sample has
 * X" check below needs, so those checks don't hinge on this particular seed.
 */
const SAMPLE_SIZE = 1000;

const sampleOf = <T>(arbitrary: fc.Arbitrary<T>, numRuns: number = SAMPLE_SIZE): T[] =>
  fc.sample(arbitrary, { seed: SEED, numRuns });

// ---------------------------------------------------------------------------
// Judging and reporting helpers
// ---------------------------------------------------------------------------

/** The code points of `text`, from the string iterator. A lone surrogate counts as one code point. */
const codePointsOf = (text: string): number[] =>
  Array.from(text, (character) => character.codePointAt(0) ?? -1);

const isSurrogate = (codePoint: number): boolean => codePoint >= 0xd800 && codePoint <= 0xdfff;

/**
 * The second lone-surrogate judge, with no regex. The string iterator yields a
 * valid surrogate pair as one astral code point, so a code point that is still
 * a surrogate has no partner.
 */
const countLoneSurrogates = (text: string): number =>
  codePointsOf(text).filter(isSurrogate).length;

const hasAstralCodePoint = (text: string): boolean =>
  codePointsOf(text).some((codePoint) => codePoint > 0xffff);

const hasExtensionCharacter = (text: string): boolean =>
  codePointsOf(text).some((codePoint) => isGsm7ExtensionCodePoint(codePoint));

const formatCodePoint = (codePoint: number): string =>
  `U+${codePoint.toString(16).toUpperCase().padStart(4, "0")}`;

// -0 prints as "0" with String(), which would hide it in a failure report.
const showNumber = (value: number): string => (Object.is(value, -0) ? "-0" : String(value));

/**
 * The first few samples for which `isBad` holds, written as JSON so lone
 * surrogates and control characters stay readable in a failure report. An empty
 * list means every sample passed.
 */
const badTexts = (samples: readonly string[], isBad: (text: string) => boolean): string[] =>
  samples
    .filter((text) => isBad(text))
    .slice(0, 5)
    .map((text) => JSON.stringify(text));

/** Like `badTexts`, for numbers. */
const badNumbers = (samples: readonly number[], isBad: (value: number) => boolean): string[] =>
  samples
    .filter((value) => isBad(value))
    .slice(0, 5)
    .map(showNumber);

/** Asserts that at least one sample satisfies `predicate`, and says what is missing when none does. */
const expectSome = <T>(
  samples: readonly T[],
  predicate: (value: T) => boolean,
  missing: string,
): void => {
  expect(samples.some((value) => predicate(value)), `no sample ${missing}`).toBe(true);
};

type NamedCodePoint = readonly [codePoint: number, name: string];

const NAIRA_SIGN = "\u20a6"; // U+20A6

// Editors and LLM output often put these in place of plain ', ", ... and -.
// None is in either GSM-7 set (Requirement 11.6).
const SMART_PUNCTUATION: readonly NamedCodePoint[] = [
  [0x2018, "LEFT SINGLE QUOTATION MARK"],
  [0x2019, "RIGHT SINGLE QUOTATION MARK"],
  [0x201c, "LEFT DOUBLE QUOTATION MARK"],
  [0x201d, "RIGHT DOUBLE QUOTATION MARK"],
  [0x2026, "HORIZONTAL ELLIPSIS"],
  [0x2013, "EN DASH"],
  [0x2014, "EM DASH"],
];

// ---------------------------------------------------------------------------
// Sampling itself
// ---------------------------------------------------------------------------

describe("fixed-seed sampling", () => {
  it("returns the same values on every call, so a failing check can be replayed", () => {
    expect(sampleOf(syntheticMsisdn, 50)).toEqual(sampleOf(syntheticMsisdn, 50));
    expect(sampleOf(adversarialText, 50)).toEqual(sampleOf(adversarialText, 50));
    expect(sampleOf(invalidDuration, 50)).toEqual(sampleOf(invalidDuration, 50));
  });
});

// ---------------------------------------------------------------------------
// Run parameters
// ---------------------------------------------------------------------------

describe("propertyParams", () => {
  // Requirement 18.1
  it("asks for at least 100 runs", () => {
    expect(Number.isInteger(propertyParams.numRuns)).toBe(true);
    expect(propertyParams.numRuns).toBeGreaterThanOrEqual(100);
  });

  // Requirement 18.3: with no fixed seed, every run draws new inputs and a
  // failure report carries the seed that fast-check chose.
  it("fixes no seed", () => {
    expect(Object.keys(propertyParams)).not.toContain("seed");
  });
});

// ---------------------------------------------------------------------------
// GSM-7 text
// ---------------------------------------------------------------------------

describe("gsm7BasicText", () => {
  it("holds only basic-set characters, so every character costs 1 septet", () => {
    const samples = sampleOf(gsm7BasicText);

    expect(badTexts(samples, (text) => !isGsm7Text(text))).toEqual([]);
    expect(badTexts(samples, hasExtensionCharacter)).toEqual([]);
    expectSome(samples, (text) => text.length > 0, "is not empty");
  });
});

describe("gsm7Text", () => {
  it("always satisfies isGsm7Text", () => {
    const samples = sampleOf(gsm7Text);

    expect(badTexts(samples, (text) => !isGsm7Text(text))).toEqual([]);
  });

  // Requirement 18.4: GSM7_Text that contains GSM7_Extension_Set characters.
  it("mixes extension-table characters into basic text, form feed included", () => {
    const samples = sampleOf(gsm7Text);

    // A quarter is a floor, not the rate: the generator aims for well over half.
    expect(samples.filter(hasExtensionCharacter).length).toBeGreaterThanOrEqual(SAMPLE_SIZE / 4);
    expectSome(samples, (text) => text.includes("\f"), "contains a form feed");
    expectSome(
      samples,
      (text) => codePointsOf(text).some((codePoint) => isGsm7BasicCodePoint(codePoint)),
      "contains a basic-set character",
    );
  });
});

describe("the text arbitraries documented as possibly empty", () => {
  const arbitraries: ReadonlyArray<readonly [name: string, arbitrary: fc.Arbitrary<string>]> = [
    ["gsm7BasicText", gsm7BasicText],
    ["gsm7Text", gsm7Text],
    ["astralText", astralText],
  ];

  for (const [name, arbitrary] of arbitraries) {
    it(`${name} produces the empty string`, () => {
      expectSome(sampleOf(arbitrary), (text) => text === "", "is the empty string");
    });
  }
});

// ---------------------------------------------------------------------------
// Full-Unicode text and lone surrogates
// ---------------------------------------------------------------------------

// A label, the text, and whether it holds an unpaired surrogate. The expected
// values follow from the UTF-16 rules: a pair is a high surrogate (U+D800 to
// U+DBFF) directly followed by a low one (U+DC00 to U+DFFF), in that order.
type LoneSurrogateAnchor = readonly [label: string, text: string, hasLone: boolean];

const LONE_SURROGATE_ANCHORS: readonly LoneSurrogateAnchor[] = [
  ["the empty string", "", false],
  ["plain ASCII", "abc", false],
  ["an emoji, which is a valid pair (U+1F44B)", "\u{1f44b}", false],
  ["a valid pair written as two escapes", "\ud83d\udc4b", false],
  ["a lone high surrogate", "\ud800", true],
  ["a lone low surrogate", "\udc00", true],
  ["a high surrogate before a letter", "a\ud800b", true],
  ["a low surrogate after a letter", "a\udc00b", true],
  ["a low surrogate before a high one", "\udc00\ud800", true],
  ["a valid pair followed by a lone low surrogate", "\u{1f44b}\udc00", true],
  ["a lone high surrogate before a valid pair", "\ud800\u{1f44b}", true],
];

describe("hasLoneSurrogate", () => {
  // The helper is the judge in several later tests, so it is checked on its own
  // against the anchors above, and against the iterator-based second judge.
  for (const [label, text, hasLone] of LONE_SURROGATE_ANCHORS) {
    it(`${hasLone ? "finds" : "does not find"} a lone surrogate in ${label}`, () => {
      expect(hasLoneSurrogate(text)).toBe(hasLone);
      expect(countLoneSurrogates(text) > 0).toBe(hasLone);
    });
  }
});

describe("astralText", () => {
  it("never contains a lone surrogate", () => {
    const samples = sampleOf(astralText);

    expect(badTexts(samples, hasLoneSurrogate)).toEqual([]);
    expect(badTexts(samples, (text) => countLoneSurrogates(text) > 0)).toEqual([]);
  });

  it("includes characters beyond the Basic Multilingual Plane", () => {
    expectSome(sampleOf(astralText), hasAstralCodePoint, "has a code point above U+FFFF");
  });
});

describe("loneSurrogateText", () => {
  // Requirement 18.4: text with Lone_Surrogates.
  it("always contains a lone surrogate, by both judges", () => {
    const samples = sampleOf(loneSurrogateText);

    expect(badTexts(samples, (text) => !hasLoneSurrogate(text))).toEqual([]);
    expect(badTexts(samples, (text) => countLoneSurrogates(text) === 0)).toEqual([]);
  });
});

describe("adversarialText", () => {
  it("mixes text with lone surrogates and well-formed text with astral characters", () => {
    const samples = sampleOf(adversarialText);

    expectSome(samples, (text) => countLoneSurrogates(text) > 0, "has a lone surrogate");
    expectSome(
      samples,
      (text) => countLoneSurrogates(text) === 0 && hasAstralCodePoint(text),
      "is well-formed text with an astral code point",
    );
  });

  it("is judged the same way by both lone-surrogate checks", () => {
    const samples = sampleOf(adversarialText);

    expect(
      badTexts(samples, (text) => hasLoneSurrogate(text) !== (countLoneSurrogates(text) > 0)),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Code points outside both GSM-7 sets
// ---------------------------------------------------------------------------

describe("outOfSetCodePoint", () => {
  it("is always one code point that is in neither GSM-7 set", () => {
    const samples = sampleOf(outOfSetCodePoint);

    // An astral character is two UTF-16 code units and a lone surrogate is one,
    // yet each is a single code point to the string iterator.
    expect(badTexts(samples, (text) => codePointsOf(text).length !== 1)).toEqual([]);
    expect(
      badTexts(samples, (text) =>
        codePointsOf(text).some(
          (codePoint) => isGsm7BasicCodePoint(codePoint) || isGsm7ExtensionCodePoint(codePoint),
        ),
      ),
    ).toEqual([]);
    expect(badTexts(samples, isGsm7Text)).toEqual([]);
  });

  it("covers astral characters, lone surrogates, the naira sign and smart punctuation", () => {
    const samples = sampleOf(outOfSetCodePoint);

    expectSome(samples, hasAstralCodePoint, "is an astral character");
    expectSome(samples, (text) => countLoneSurrogates(text) > 0, "is a lone surrogate");
    expectSome(samples, (text) => text === NAIRA_SIGN, "is the naira sign (U+20A6)");
    for (const [codePoint, name] of SMART_PUNCTUATION) {
      expectSome(
        samples,
        (text) => text === String.fromCodePoint(codePoint),
        `is ${formatCodePoint(codePoint)} ${name}`,
      );
    }
  });
});

// ---------------------------------------------------------------------------
// Synthetic request fields
// ---------------------------------------------------------------------------

describe("syntheticMsisdn", () => {
  // The synthetic range from security.md, as its first and last numbers. No
  // number outside the range is written anywhere in this file.
  const FIRST = "+2348000000001";
  const LAST = "+2348000000099";
  const lowest = Number(FIRST.slice(1));
  const highest = Number(LAST.slice(1));

  // Anchored on the whole string, so a number just below or above the range can't match.
  const SYNTHETIC_MSISDN = /^\+2348000000(?:00[1-9]|0[1-9]\d)$/;
  const E164_NUMBER = /^\+[1-9]\d{7,14}$/;

  // More samples than the other checks: all 99 numbers have to turn up, and
  // fast-check favours the ends of a range over its middle.
  const MSISDN_SAMPLE_SIZE = 3000;

  // Requirement 18.5
  it("only produces numbers from +2348000000001 to +2348000000099, in E.164 form", () => {
    const samples = sampleOf(syntheticMsisdn, MSISDN_SAMPLE_SIZE);

    expect(badTexts(samples, (value) => !SYNTHETIC_MSISDN.test(value))).toEqual([]);
    expect(badTexts(samples, (value) => !E164_NUMBER.test(value))).toEqual([]);
    expect(
      badTexts(samples, (value) => {
        const number = Number(value.slice(1));
        return !(number >= lowest && number <= highest);
      }),
    ).toEqual([]);
  });

  it("reaches all 99 numbers of the range", () => {
    const seen = new Set(sampleOf(syntheticMsisdn, MSISDN_SAMPLE_SIZE));
    const wanted = Array.from(
      { length: highest - lowest + 1 },
      (_, offset) => `+${lowest + offset}`,
    );

    expect(wanted).toHaveLength(99);
    expect(wanted.filter((number) => !seen.has(number))).toEqual([]);
  });
});

describe("PLACEHOLDER_NETWORK_CODE", () => {
  // Requirement 18.6: a placeholder, never a real operator's code. Real codes
  // are numeric, and an empty value would fail the empty_field check.
  it("is non-empty and non-numeric", () => {
    expect(PLACEHOLDER_NETWORK_CODE.trim()).not.toBe("");
    expect(PLACEHOLDER_NETWORK_CODE).not.toMatch(/^\d+$/);
    expect(Number.isNaN(Number(PLACEHOLDER_NETWORK_CODE))).toBe(true);
  });
});

describe("serviceCode", () => {
  const SERVICE_CODE = /^\*\d+(?:\*\d+)*#$/;

  it("always matches the Service_Code grammar", () => {
    const samples = sampleOf(serviceCode);

    expect(badTexts(samples, (code) => !SERVICE_CODE.test(code))).toEqual([]);
  });

  it("produces both single-group codes like *919# and multi-group codes like *384*1234#", () => {
    const samples = sampleOf(serviceCode);

    expectSome(samples, (code) => /^\*\d+#$/.test(code), "has a single digit group");
    expectSome(samples, (code) => /^\*\d+(?:\*\d+)+#$/.test(code), "has several digit groups");
  });
});

// ---------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------

// What the timing checks accept: finite and not negative. -0 >= 0 is true, so
// both zeros count, and NaN and the infinities do not.
const isValidDuration = (ms: number): boolean => Number.isFinite(ms) && ms >= 0;

describe("validDuration", () => {
  it("only produces finite numbers that are not negative", () => {
    const samples = sampleOf(validDuration);

    expect(badNumbers(samples, (ms) => !isValidDuration(ms))).toEqual([]);
  });

  it("includes both zeros, whole numbers and fractions", () => {
    const samples = sampleOf(validDuration);

    expectSome(samples, (ms) => Object.is(ms, 0), "is +0");
    expectSome(samples, (ms) => Object.is(ms, -0), "is -0");
    expectSome(samples, (ms) => Number.isInteger(ms) && ms > 0, "is a positive whole number");
    expectSome(samples, (ms) => !Number.isInteger(ms), "has a fractional part");
  });
});

describe("invalidDuration", () => {
  it("only produces negative numbers, infinities and NaN, and never -0", () => {
    const samples = sampleOf(invalidDuration);

    // No sample may be a valid duration. -0 is valid, so a -0 would be reported here.
    expect(badNumbers(samples, isValidDuration)).toEqual([]);
  });

  it("includes NaN, both infinities, negative whole numbers and negative fractions", () => {
    const samples = sampleOf(invalidDuration);

    expectSome(samples, (ms) => Number.isNaN(ms), "is NaN");
    expectSome(samples, (ms) => ms === Number.POSITIVE_INFINITY, "is Infinity");
    expectSome(samples, (ms) => ms === Number.NEGATIVE_INFINITY, "is -Infinity");
    expectSome(samples, (ms) => Number.isInteger(ms) && ms < 0, "is a negative whole number");
    expectSome(
      samples,
      (ms) => Number.isFinite(ms) && !Number.isInteger(ms) && ms < 0,
      "is a negative fraction",
    );
  });
});

// ---------------------------------------------------------------------------
// Echo markers
// ---------------------------------------------------------------------------

// `QX7` followed by 5 to 20 characters from `QXZJ79`: 8 to 23 characters in all.
const TEXT_MARKER = /^QX7[QXZJ79]{5,20}$/;

const isTextMarker = (value: unknown): boolean =>
  typeof value === "string" && TEXT_MARKER.test(value);

// Negative, so it is an invalid HTTP status, config override and duration alike.
const isNumberMarker = (value: unknown): boolean =>
  typeof value === "number" && Number.isFinite(value) && value < 0 && String(value).length >= 8;

describe("echoMarkerText", () => {
  it("is QX7 plus 5 to 20 characters from QXZJ79", () => {
    const samples = sampleOf(echoMarkerText);

    expect(badTexts(samples, (marker) => !TEXT_MARKER.test(marker))).toEqual([]);
    expectSome(samples, (marker) => marker.length === 8, "has the shortest length, 8");
    expectSome(samples, (marker) => marker.length === 23, "has the longest length, 23");
  });

  // Form decoding and the * split of the text field must leave a marker intact.
  it("holds none of the characters that form decoding or the * split would change", () => {
    const samples = sampleOf(echoMarkerText);

    expect(badTexts(samples, (marker) => /[*&=+%#; ]/.test(marker))).toEqual([]);
  });
});

describe("echoMarkerNumber", () => {
  it("is always a negative number whose string form has 8 or more characters", () => {
    const samples = sampleOf(echoMarkerNumber);

    expect(badNumbers(samples, (marker) => !isNumberMarker(marker))).toEqual([]);
    expectSome(samples, (marker) => Number.isInteger(marker), "is a whole number");
    expectSome(samples, (marker) => !Number.isInteger(marker), "has a fractional part");
  });
});

describe("echoMarker", () => {
  it("is a text or numeric marker, with a string form of 8 or more characters", () => {
    const samples = sampleOf(echoMarker);

    const bad = samples.filter(
      (marker) =>
        String(marker).length < 8 || !(isTextMarker(marker) || isNumberMarker(marker)),
    );
    expect(bad.slice(0, 5).map(String)).toEqual([]);
    expectSome(samples, (marker) => typeof marker === "string", "is a text marker");
    expectSome(samples, (marker) => typeof marker === "number", "is a numeric marker");
  });
});
