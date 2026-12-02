// Unit tests for the screen meter in screen.ts.
//
// Validates: Requirements 10.4, 10.5, 10.6, 10.7, 11.4, 11.5, 11.6, 12.5, 12.6,
// 12.7, 12.8.
//
// Non-ASCII characters are written as \u escapes so no editor or tool can turn
// them into a different character.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { isGsm7BasicCodePoint, isGsm7ExtensionCodePoint, isGsm7Text } from "./gsm7.js";
import type { UssdReply } from "./reply.js";
import { DEFAULT_SCREEN_LIMITS, measureReply, measureScreen } from "./screen.js";
import type { ScreenLimits } from "./screen.js";
import {
  adversarialText,
  gsm7BasicText,
  gsm7Text,
  outOfSetCodePoint,
  propertyParams,
  screenLimits,
} from "./testing/generators.js";

const NAIRA_SIGN = "\u20a6";
const WAVING_HAND = "\u{1F44B}";
const ELLIPSIS = "\u2026";
const EURO_SIGN = "\u20ac";

/** The ten extension-table characters. Each costs 2 septets. */
const EXTENSION_CHARACTERS: readonly string[] = [
  "\f",
  "^",
  "{",
  "}",
  "\\",
  "[",
  "~",
  "]",
  "|",
  EURO_SIGN,
];

/** Smart punctuation that editors and LLM output put in place of plain ASCII. */
const SMART_PUNCTUATION: readonly (readonly [name: string, character: string])[] = [
  ["LEFT SINGLE QUOTATION MARK", "\u2018"],
  ["RIGHT SINGLE QUOTATION MARK", "\u2019"],
  ["LEFT DOUBLE QUOTATION MARK", "\u201c"],
  ["RIGHT DOUBLE QUOTATION MARK", "\u201d"],
  ["HORIZONTAL ELLIPSIS", ELLIPSIS],
  ["EN DASH", "\u2013"],
  ["EM DASH", "\u2014"],
];

/** `count` basic GSM-7 characters, one septet each. */
const basic = (count: number): string => "a".repeat(count);

describe("DEFAULT_SCREEN_LIMITS", () => {
  it("is 182 septets and 80 UCS-2 units", () => {
    expect(DEFAULT_SCREEN_LIMITS).toEqual({ gsm7Septets: 182, ucs2Units: 80 });
  });

  it("is frozen, so no caller can change the default for everyone", () => {
    expect(Object.isFrozen(DEFAULT_SCREEN_LIMITS)).toBe(true);
  });
});

describe("measureScreen", () => {
  describe("GSM-7 text", () => {
    it("measures the empty string as gsm7, length 0, not over, nothing outside GSM-7", () => {
      expect(measureScreen("")).toEqual({
        encoding: "gsm7",
        length: 0,
        limit: 182,
        overLimit: false,
        nonGsm7: [],
      });
    });

    it("measures NGN 5,000 as gsm7, length 9", () => {
      const measurement = measureScreen("NGN 5,000");
      expect(measurement.encoding).toBe("gsm7");
      expect(measurement.length).toBe(9);
      expect(measurement.nonGsm7).toEqual([]);
    });

    it("measures {PIN} as gsm7, length 7: both braces cost 2", () => {
      const measurement = measureScreen("{PIN}");
      expect(measurement.encoding).toBe("gsm7");
      expect(measurement.length).toBe(7);
      expect(measurement.nonGsm7).toEqual([]);
    });

    it("counts a line feed as one septet", () => {
      expect(measureScreen("1. Send\n2. Buy")).toMatchObject({ encoding: "gsm7", length: 14 });
    });

    it("costs 2 for a form feed", () => {
      expect(measureScreen("\f")).toMatchObject({ encoding: "gsm7", length: 2, nonGsm7: [] });
    });

    for (const character of EXTENSION_CHARACTERS) {
      const label = `U+${character.codePointAt(0)?.toString(16).toUpperCase().padStart(4, "0")}`;

      it(`costs 2 septets for the extension character ${label}, alone and inside text`, () => {
        expect(measureScreen(character)).toMatchObject({ encoding: "gsm7", length: 2 });
        expect(measureScreen(`a${character}b`)).toMatchObject({ encoding: "gsm7", length: 4 });
      });
    }

    it("measures the euro sign alone as gsm7, length 2", () => {
      expect(measureScreen(EURO_SIGN)).toMatchObject({
        encoding: "gsm7",
        length: 2,
        nonGsm7: [],
      });
    });

    it("measures all ten extension characters together as 20 septets", () => {
      expect(measureScreen(EXTENSION_CHARACTERS.join(""))).toMatchObject({
        encoding: "gsm7",
        length: 20,
      });
    });
  });

  describe("UCS-2 text", () => {
    it("measures the naira sign in an amount as ucs2, length 6, nonGsm7 [naira sign]", () => {
      expect(measureScreen(`${NAIRA_SIGN}5,000`)).toMatchObject({
        encoding: "ucs2",
        length: 6,
        nonGsm7: [NAIRA_SIGN],
      });
    });

    it("measures an emoji as ucs2 and counts it as two UTF-16 units", () => {
      expect(measureScreen(`Hi ${WAVING_HAND}`)).toMatchObject({
        encoding: "ucs2",
        length: 5,
        nonGsm7: [WAVING_HAND],
      });
    });

    it("counts the whole text in UTF-16 units once it is ucs2, extension characters included", () => {
      // 1 (a) + 1 (naira sign) + 1 ({): { costs 1 unit here, not 2 septets.
      expect(measureScreen(`a${NAIRA_SIGN}{`)).toMatchObject({ encoding: "ucs2", length: 3 });
    });

    it("measures a lone high surrogate as ucs2 with a one-unit nonGsm7 entry", () => {
      expect(measureScreen("\ud800")).toMatchObject({
        encoding: "ucs2",
        length: 1,
        nonGsm7: ["\ud800"],
      });
    });

    it("measures a lone low surrogate inside GSM-7 text as ucs2 with a one-unit entry", () => {
      expect(measureScreen("NGN \udc00 5,000")).toMatchObject({
        encoding: "ucs2",
        length: 11,
        nonGsm7: ["\udc00"],
      });
    });

    it("lists each distinct non-GSM-7 character once, in order of first occurrence", () => {
      expect(measureScreen(`${NAIRA_SIGN}${NAIRA_SIGN}a${ELLIPSIS}${NAIRA_SIGN}`).nonGsm7).toEqual([
        NAIRA_SIGN,
        ELLIPSIS,
      ]);
    });
  });

  describe("smart punctuation", () => {
    for (const [name, character] of SMART_PUNCTUATION) {
      it(`reports ${name} alone as ucs2 with nonGsm7 equal to exactly that character`, () => {
        expect(measureScreen(character)).toMatchObject({
          encoding: "ucs2",
          length: 1,
          nonGsm7: [character],
        });
      });

      it(`reports ${name} inside GSM-7 text as ucs2 with nonGsm7 equal to exactly that character`, () => {
        expect(measureScreen(`Sent${character} ok`)).toMatchObject({
          encoding: "ucs2",
          length: 8,
          nonGsm7: [character],
        });
      });
    }

    it("measures Sent... with an ellipsis as ucs2, length 5, nonGsm7 [ellipsis]", () => {
      expect(measureScreen(`Sent${ELLIPSIS}`)).toMatchObject({
        encoding: "ucs2",
        length: 5,
        nonGsm7: [ELLIPSIS],
      });
    });

    it("keeps the plain ASCII forms in gsm7", () => {
      expect(measureScreen("It's \"ok\" - sent...")).toMatchObject({
        encoding: "gsm7",
        nonGsm7: [],
      });
    });
  });

  describe("default limits", () => {
    it("reports limit 182 for gsm7 and 80 for ucs2 when no limits are passed", () => {
      expect(measureScreen("hello").limit).toBe(182);
      expect(measureScreen(`${NAIRA_SIGN}5`).limit).toBe(80);
    });

    it("does not flag 182 basic characters", () => {
      expect(measureScreen(basic(182))).toMatchObject({ length: 182, limit: 182, overLimit: false });
    });

    it("flags 183 basic characters", () => {
      expect(measureScreen(basic(183))).toMatchObject({ length: 183, limit: 182, overLimit: true });
    });

    it("does not flag 180 basic characters plus { (182 septets)", () => {
      expect(measureScreen(`${basic(180)}{`)).toMatchObject({
        encoding: "gsm7",
        length: 182,
        overLimit: false,
      });
    });

    it("flags 181 basic characters plus { (183 septets)", () => {
      expect(measureScreen(`${basic(181)}{`)).toMatchObject({
        encoding: "gsm7",
        length: 183,
        overLimit: true,
      });
    });

    it("does not flag a ucs2 text of 80 units", () => {
      expect(measureScreen(`${NAIRA_SIGN}${basic(79)}`)).toMatchObject({
        encoding: "ucs2",
        length: 80,
        limit: 80,
        overLimit: false,
      });
    });

    it("flags a ucs2 text of 81 units", () => {
      expect(measureScreen(`${NAIRA_SIGN}${basic(80)}`)).toMatchObject({
        encoding: "ucs2",
        length: 81,
        limit: 80,
        overLimit: true,
      });
    });

    it("flags a ucs2 text of 100 units, which would fit the gsm7 limit", () => {
      expect(measureScreen(`${NAIRA_SIGN}${basic(99)}`)).toMatchObject({
        encoding: "ucs2",
        length: 100,
        limit: 80,
        overLimit: true,
      });
    });

    it("measures against the same limits when DEFAULT_SCREEN_LIMITS is passed explicitly", () => {
      const text = `${NAIRA_SIGN}${basic(80)}`;
      expect(measureScreen(text, DEFAULT_SCREEN_LIMITS)).toEqual(measureScreen(text));
    });
  });

  describe("custom limits", () => {
    const limits: ScreenLimits = { gsm7Septets: 10, ucs2Units: 5 };

    it("uses gsm7Septets for a gsm7 screen", () => {
      expect(measureScreen(basic(10), limits)).toMatchObject({ limit: 10, overLimit: false });
      expect(measureScreen(basic(11), limits)).toMatchObject({ limit: 10, overLimit: true });
    });

    it("uses ucs2Units for a ucs2 screen", () => {
      expect(measureScreen(`${NAIRA_SIGN}bcde`, limits)).toMatchObject({
        length: 5,
        limit: 5,
        overLimit: false,
      });
      expect(measureScreen(`${NAIRA_SIGN}bcdef`, limits)).toMatchObject({
        length: 6,
        limit: 5,
        overLimit: true,
      });
    });

    it("applies the gsm7 limit to a text that the default would call fine", () => {
      expect(measureScreen(basic(50), limits).overLimit).toBe(true);
      expect(measureScreen(basic(50)).overLimit).toBe(false);
    });

    it("accepts an object with extra fields, such as a resolved protocol config", () => {
      const configShaped = {
        gsm7Septets: 10,
        ucs2Units: 5,
        replyDeadlineMs: 10000,
        sessionLifetimeMs: 180000,
      };
      expect(measureScreen(basic(11), configShaped)).toMatchObject({ limit: 10, overLimit: true });
      expect(measureScreen(`${NAIRA_SIGN}bcdef`, configShaped)).toMatchObject({
        limit: 5,
        overLimit: true,
      });
    });
  });
});

describe("measureReply", () => {
  const reply = (kind: UssdReply["kind"], screenText: string): UssdReply => ({ kind, screenText });

  it("ignores the CON prefix: CON plus 182 basic characters is length 182, not over", () => {
    expect(measureReply(reply("CON", basic(182)))).toMatchObject({
      encoding: "gsm7",
      length: 182,
      limit: 182,
      overLimit: false,
    });
  });

  it("ignores the END prefix: END plus 183 basic characters is over", () => {
    expect(measureReply(reply("END", basic(183)))).toMatchObject({
      length: 183,
      overLimit: true,
    });
  });

  it("measures an empty screen text as length 0", () => {
    expect(measureReply(reply("CON", ""))).toMatchObject({ encoding: "gsm7", length: 0 });
  });

  it("reports the same measurement as measureScreen of the screen text", () => {
    const screenTexts = ["", "NGN 5,000", "{PIN}", `${NAIRA_SIGN}5,000`, `Hi ${WAVING_HAND}`];
    for (const screenText of screenTexts) {
      expect(measureReply(reply("CON", screenText))).toEqual(measureScreen(screenText));
      expect(measureReply(reply("END", screenText))).toEqual(measureScreen(screenText));
    }
  });

  it("passes custom limits through", () => {
    const limits: ScreenLimits = { gsm7Septets: 10, ucs2Units: 5 };
    expect(measureReply(reply("CON", basic(11)), limits)).toMatchObject({
      limit: 10,
      overLimit: true,
    });
    expect(measureReply(reply("CON", `${NAIRA_SIGN}bcdef`), limits)).toMatchObject({
      limit: 5,
      overLimit: true,
    });
  });
});

describe("measureScreen properties", () => {
  // Mixes GSM-7 text, adversarial Unicode (astral code points, lone
  // surrogates), GSM-7 text with exactly one out-of-set code point inserted in
  // the middle, and a few fixed anchors.
  const agreementText: fc.Arbitrary<string> = fc.oneof(
    gsm7Text,
    adversarialText,
    fc
      .tuple(gsm7Text, outOfSetCodePoint, gsm7Text)
      .map(([before, outOfSet, after]) => before + outOfSet + after),
    fc.constantFrom("", "NGN 5,000", "{PIN}", "\u20a6"),
  );

  // The expected answer, computed without measureScreen: walk the code points
  // and test each against the two GSM-7 sets.
  const everyCodePointInGsm7Sets = (text: string): boolean => {
    for (const ch of text) {
      const codePoint = ch.codePointAt(0) ?? -1;
      if (!isGsm7BasicCodePoint(codePoint) && !isGsm7ExtensionCodePoint(codePoint)) {
        return false;
      }
    }
    return true;
  };

  // Feature: ussd-protocol, Property 21: GSM-7 / UCS-2 agreement
  // Validates: Requirements 10.1, 11.1, 13.1
  //
  // This property reads the same GSM-7 tables as the meter, so a wrong table
  // entry would make both sides agree on the wrong answer. Only the
  // table-pinning test in gsm7.test.ts catches that.
  it("reports gsm7 exactly when every code point is in the GSM-7 sets, and ucs2 otherwise", () => {
    fc.assert(
      fc.property(agreementText, (s) => {
        const expectedGsm7 = isGsm7Text(s);
        // The two independent ways of computing the expectation agree.
        expect(everyCodePointInGsm7Sets(s)).toBe(expectedGsm7);

        const measurement = measureScreen(s);
        expect(measurement.encoding).toBe(expectedGsm7 ? "gsm7" : "ucs2");
        // nonGsm7 is empty exactly when the screen is gsm7.
        expect(measurement.nonGsm7.length === 0).toBe(measurement.encoding === "gsm7");
      }),
      propertyParams,
    );
  });

  // The ten extension-table characters, written out here on purpose so the
  // expected septet count doesn't just mirror the module's own table.
  const EXPECTED_EXTENSION_CHARS: ReadonlySet<string> = new Set([
    "\f",
    "^",
    "{",
    "}",
    "\\",
    "[",
    "~",
    "]",
    "|",
    "\u20ac",
  ]);

  const septetText: fc.Arbitrary<string> = fc.oneof(
    gsm7Text,
    gsm7BasicText,
    fc.constantFrom("", "NGN 5,000", "{PIN}", "\f", "\u20ac", "^{}\\[~]|"),
  );

  // Feature: ussd-protocol, Property 22: Septet model
  // Validates: Requirements 10.1, 10.2, 10.3, 13.2
  it("measures GSM-7 text as basic characters plus twice the extension characters", () => {
    fc.assert(
      fc.property(septetText, (s) => {
        // Expected count, computed without measureScreen.
        let basicCount = 0;
        let extensionCount = 0;
        let unexpectedCount = 0;
        for (const ch of s) {
          if (EXPECTED_EXTENSION_CHARS.has(ch)) {
            extensionCount += 1;
          } else if (isGsm7BasicCodePoint(ch.codePointAt(0) ?? -1)) {
            basicCount += 1;
          } else {
            unexpectedCount += 1;
          }
        }
        // The generators only produce GSM-7 text.
        expect(unexpectedCount).toBe(0);

        const codePointCount = [...s].length;
        const measurement = measureScreen(s);

        expect(measurement.encoding).toBe("gsm7");
        expect(measurement.nonGsm7).toEqual([]);
        expect(measurement.length).toBe(basicCount + 2 * extensionCount);
        expect(measurement.length).toBeGreaterThanOrEqual(codePointCount);
        expect(measurement.length).toBeLessThanOrEqual(2 * codePointCount);
      }),
      propertyParams,
    );
  });

  // UCS-2 text: at least one code point outside both GSM-7 sets, inserted at a
  // random position in adversarial text or in mostly-GSM-7 text.
  const ucs2TextArb: fc.Arbitrary<string> = fc.oneof(
    fc
      .tuple(adversarialText, outOfSetCodePoint, adversarialText)
      .map(([before, intruder, after]) => before + intruder + after),
    fc
      .tuple(gsm7Text, outOfSetCodePoint, gsm7Text)
      .map(([before, intruder, after]) => before + intruder + after),
  );

  // Feature: ussd-protocol, Property 23: UCS-2 length
  // Validates: Requirements 11.1, 13.3
  it("measures UCS-2 text as its UTF-16 code-unit count", () => {
    fc.assert(
      fc.property(ucs2TextArb, (s) => {
        // The generator guarantees at least one out-of-set code point.
        expect(isGsm7Text(s)).toBe(false);

        // UTF-16 units counted independently, one code point at a time.
        const unitsPerCodePoint = [...s].reduce((n, ch) => n + ch.length, 0);

        const measurement = measureScreen(s);
        expect(measurement.encoding).toBe("ucs2");
        expect(measurement.length).toBe(s.length);
        expect(measurement.length).toBe(unitsPerCodePoint);
      }),
      propertyParams,
    );
  });

  // GSM-7 operands, with fixed anchors mixed in so the empty string and
  // extension-only operands turn up often.
  const additivityOperand: fc.Arbitrary<string> = fc.oneof(
    gsm7Text,
    gsm7BasicText,
    fc.constantFrom("", "{", "\f", "\u20ac"),
  );

  // Feature: ussd-protocol, Property 24: Septet additivity
  // Validates: Requirements 13.4
  //
  // Additivity holds because GSM-7 length is a per-character sum: each basic
  // character costs 1 and each extension character costs 2, wherever it sits.
  // It would NOT hold across a UCS-2 operand: one out-of-set character switches
  // the whole text to UTF-16 code-unit counting, so the parts and the whole are
  // counted in different units. That is why this property is restricted to
  // GSM-7 text.
  it("measures a followed by b as the sum of the lengths of a and b", () => {
    fc.assert(
      fc.property(fc.tuple(additivityOperand, additivityOperand), ([a, b]) => {
        const measurementA = measureScreen(a);
        const measurementB = measureScreen(b);
        const measurementAB = measureScreen(a + b);

        expect(measurementA.encoding).toBe("gsm7");
        expect(measurementB.encoding).toBe("gsm7");
        expect(measurementAB.encoding).toBe("gsm7");
        expect(measurementAB.length).toBe(measurementA.length + measurementB.length);
      }),
      propertyParams,
    );
  });

  // The single out-of-set operand: the generated code points, plus fixed
  // anchors (naira sign, ellipsis, left double quote, an emoji, and a lone
  // high and a lone low surrogate) so each always turns up.
  const intruder: fc.Arbitrary<string> = fc.oneof(
    outOfSetCodePoint,
    fc.constantFrom("\u20a6", "\u2026", "\u201c", "\u{1F44B}", "\uD800", "\uDC00"),
  );

  // Feature: ussd-protocol, Property 25: One-character UCS-2 fallback
  // Validates: Requirements 13.5
  //
  // c.length is 1 for a BMP character or a lone surrogate and 2 for an astral
  // code point. A lone surrogate stays lone in every placement below: a is
  // GSM-7 text, so it holds no surrogate that could pair with c.
  it("switches GSM-7 text to UCS-2 when one out-of-set code point is added", () => {
    fc.assert(
      fc.property(fc.tuple(gsm7Text, intruder), ([a, c]) => {
        // Precondition: a alone is GSM-7.
        expect(measureScreen(a).encoding).toBe("gsm7");

        const after = measureScreen(a + c);
        expect(after.encoding).toBe("ucs2");
        expect(after.length).toBe(a.length + c.length);
        expect(after.nonGsm7).toContain(c);

        const before = measureScreen(c + a);
        expect(before.encoding).toBe("ucs2");
        expect(before.length).toBe(c.length + a.length);
        expect(before.nonGsm7).toContain(c);

        const sandwich = measureScreen(a + c + a);
        expect(sandwich.encoding).toBe("ucs2");
        expect(sandwich.length).toBe(2 * a.length + c.length);
        expect(sandwich.nonGsm7).toContain(c);
      }),
      propertyParams,
    );
  });

  // GSM-7 text, adversarial Unicode, and GSM-7 pieces interleaved with several
  // out-of-set code points. The pool of fixed characters is small on purpose,
  // so the same out-of-set character repeats and duplicates occur often.
  const nonGsm7TextArb: fc.Arbitrary<string> = fc.oneof(
    adversarialText,
    gsm7Text,
    fc
      .array(fc.oneof(gsm7Text, outOfSetCodePoint, fc.constantFrom("\u20a6", "\u2026", "\u20a6")), {
        maxLength: 12,
      })
      .map((pieces) => pieces.join("")),
  );

  // Feature: ussd-protocol, Property 26: Non-GSM-7 code points are listed in order
  // Validates: Requirements 11.2, 11.3
  it("lists the distinct code points outside both GSM-7 sets in order of first occurrence", () => {
    fc.assert(
      fc.property(nonGsm7TextArb, (s) => {
        // Expected list, computed without measureScreen: walk the code points,
        // keep each one outside both sets the first time it appears.
        const expected: string[] = [];
        const seen = new Set<string>();
        for (const ch of s) {
          const codePoint = ch.codePointAt(0);
          if (codePoint === undefined) continue;
          const outside = !isGsm7BasicCodePoint(codePoint) && !isGsm7ExtensionCodePoint(codePoint);
          if (outside && !seen.has(ch)) {
            seen.add(ch);
            expected.push(ch);
          }
        }

        const measurement = measureScreen(s);
        const list = measurement.nonGsm7;

        expect(list).toStrictEqual(expected);

        if (isGsm7Text(s)) {
          expect(list).toStrictEqual([]);
        }

        for (const element of list) {
          // Exactly one code point, and outside both sets.
          expect([...element].length).toBe(1);
          const codePoint = element.codePointAt(0);
          expect(codePoint).toBeDefined();
          if (codePoint !== undefined) {
            expect(isGsm7BasicCodePoint(codePoint)).toBe(false);
            expect(isGsm7ExtensionCodePoint(codePoint)).toBe(false);
          }
        }

        expect(new Set(list).size).toBe(list.length);
        expect(measurement.encoding).toBe(list.length === 0 ? "gsm7" : "ucs2");
      }),
      propertyParams,
    );
  });

  // GSM-7 text, adversarial Unicode, GSM-7 text with one out-of-set code point
  // inserted, and long GSM-7 text (20 to 60 pieces) so lengths reach the
  // range of typical limits and fall on both sides of them.
  const overLimitText: fc.Arbitrary<string> = fc.oneof(
    gsm7Text,
    adversarialText,
    fc
      .tuple(gsm7Text, outOfSetCodePoint, gsm7Text)
      .map(([before, outOfSet, after]) => before + outOfSet + after),
    fc.array(gsm7Text, { minLength: 20, maxLength: 60 }).map((pieces) => pieces.join("")),
  );

  // Feature: ussd-protocol, Property 27: Over-limit flag tracks the applicable limit
  // Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 13.6
  it("picks the limit by encoding and flags a screen exactly when its length is greater than that limit", () => {
    fc.assert(
      fc.property(fc.tuple(overLimitText, screenLimits), ([s, limits]) => {
        const m = measureScreen(s, limits);
        const isGsm7 = m.encoding === "gsm7";

        // The applicable limit follows the encoding.
        expect(m.limit).toBe(isGsm7 ? limits.gsm7Septets : limits.ucs2Units);
        expect(m.overLimit).toBe(m.length > m.limit);

        // Expected length, computed without measureScreen.
        let expectedLength = 0;
        if (isGsm7) {
          for (const ch of s) {
            const codePoint = ch.codePointAt(0) ?? -1;
            expectedLength += isGsm7BasicCodePoint(codePoint) ? 1 : 2;
          }
        } else {
          expectedLength = s.length;
        }
        expect(m.length).toBe(expectedLength);

        // Boundary: a limit equal to the length is not over, one below it is.
        const withLimit = (value: number): ScreenLimits =>
          isGsm7 ? { ...limits, gsm7Septets: value } : { ...limits, ucs2Units: value };
        expect(measureScreen(s, withLimit(m.length)).overLimit).toBe(false);
        if (m.length >= 1) {
          expect(measureScreen(s, withLimit(m.length - 1)).overLimit).toBe(true);
        }

        // Omitted limits fall back to the defaults.
        const byDefault = measureScreen(s);
        expect(byDefault.limit).toBe(
          isGsm7 ? DEFAULT_SCREEN_LIMITS.gsm7Septets : DEFAULT_SCREEN_LIMITS.ucs2Units,
        );
        expect(byDefault.overLimit).toBe(byDefault.length > byDefault.limit);
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 27: Over-limit flag tracks the applicable limit
  // Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 13.6
  it("measures a reply as its screen text under any limits, whatever the prefix", () => {
    fc.assert(
      fc.property(
        fc.tuple(overLimitText, screenLimits, fc.constantFrom("CON" as const, "END" as const)),
        ([s, limits, kind]) => {
          const reply: UssdReply = { kind, screenText: s };
          expect(measureReply(reply, limits)).toStrictEqual(measureScreen(s, limits));
          expect(measureReply(reply)).toStrictEqual(measureScreen(s));
        },
      ),
      propertyParams,
    );
  });
});
