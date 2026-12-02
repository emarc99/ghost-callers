// Unit tests for back.ts: classifyInput (exact match on "0" and "00") and
// detectWayBack (does a screen offer the back key "0" or the exit key "00").
// They cover Requirements 16.1, 16.2, 16.3 (input classification) and 17.4,
// 17.5 (way-back anchor screens). The edge rules come from design.md, "Number_Token
// and Way_Back_Key": a key is a Number_Token equal to 0 or 00 with no letter
// directly before or after it. Property tests for this module are added in a
// later task, so each function keeps its own top-level describe block.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { classifyInput, detectWayBack } from "./back.js";
import type { InputClass, WayBack } from "./back.js";
import { adversarialText, propertyParams } from "./testing/generators.js";

const NONE: WayBack = { back: false, exit: false, offersWayBack: false };
const BACK_ONLY: WayBack = { back: true, exit: false, offersWayBack: true };
const EXIT_ONLY: WayBack = { back: false, exit: true, offersWayBack: true };
const BOTH: WayBack = { back: true, exit: true, offersWayBack: true };

describe("classifyInput", () => {
  it('classifies "0" as back (Requirement 16.1)', () => {
    expect(classifyInput("0")).toBe("back");
  });

  it('classifies "00" as exit (Requirement 16.2)', () => {
    expect(classifyInput("00")).toBe("exit");
  });

  const noneCases: Array<[label: string, input: string]> = [
    ["the empty string", ""],
    ["a space before the zero", " 0"],
    ["a space after the zero", "0 "],
    ["three zeros", "000"],
    ["a zero followed by a digit", "01"],
    ["a zero followed by a line feed", "0\n"],
    ["a zero after a line feed", "\n0"],
    ["Devanagari zero U+0966", "\u0966"],
    ["Arabic-Indic zero U+0660", "\u0660"],
  ];

  it.each(noneCases)("classifies %s as none (Requirement 16.3)", (_label, input) => {
    const expected: InputClass = "none";

    expect(classifyInput(input)).toBe(expected);
  });
});

describe("detectWayBack", () => {
  describe("screens that offer a way back (Requirement 17.4)", () => {
    const cases: Array<[screen: string, expected: WayBack]> = [
      ["1. Send\n0. Back", BACK_ONLY],
      ["00:Main menu", EXIT_ONLY],
      ["98.More 0.Back", BACK_ONLY],
      ["Press 0 to go back", BACK_ONLY],
    ];

    it.each(cases)("reports a way back for %j", (screen, expected) => {
      expect(detectWayBack(screen)).toStrictEqual(expected);
    });
  });

  describe("screens that offer no way back (Requirement 17.5)", () => {
    const screens = ["NGN 0.00", "NGN 5,000", "Acct 0012345678", "10. Help", "Code A0B"];

    it.each(screens)("reports no way back for %j", (screen) => {
      expect(detectWayBack(screen)).toStrictEqual(NONE);
    });
  });

  describe("position and the two keys", () => {
    it("finds the back key at the start of the text", () => {
      expect(detectWayBack("0. Back")).toStrictEqual(BACK_ONLY);
    });

    it("finds the back key at the end of the text", () => {
      expect(detectWayBack("Back 0")).toStrictEqual(BACK_ONLY);
    });

    it("finds a lone 0 and a lone 00", () => {
      expect(detectWayBack("0")).toStrictEqual(BACK_ONLY);
      expect(detectWayBack("00")).toStrictEqual(EXIT_ONLY);
    });

    it("reports both flags when the screen offers both keys", () => {
      expect(detectWayBack("0. Back\n00. Exit")).toStrictEqual(BOTH);
    });

    it("treats two zeros separated by a space as two back keys", () => {
      expect(detectWayBack("0 0")).toStrictEqual(BACK_ONLY);
    });
  });

  describe("letter neighbours", () => {
    const noWayBack: Array<[label: string, screen: string]> = [
      ["a letter before a 00 token", "A00"],
      ["a letter after a 00 token", "00A"],
      ["a letter before a 0 token", "A0"],
      ["a letter after a 0 token", "0A"],
      ["a Hausa letter (U+0253) before the zero", "\u02530"],
      ["a Yoruba letter (U+1ECD) before the zero", "\u1ECD0"],
      ["an astral letter (U+1D400) before the zero", "\u{1D400}0"],
      ["an astral letter (U+1D400) after the zero", "0\u{1D400}"],
    ];

    it.each(noWayBack)("reports no way back for %s", (_label, screen) => {
      expect(detectWayBack(screen)).toStrictEqual(NONE);
    });

    it("does not count a lone surrogate before the zero as a letter", () => {
      // U+D800 on its own is not a letter, so it doesn't block the key. This
      // errs toward finding a way back, as the module comment requires.
      expect(detectWayBack("\uD8000")).toStrictEqual(BACK_ONLY);
    });
  });

  describe("punctuation neighbours", () => {
    const wayBack: Array<[screen: string]> = [["(0)"], ["[0]"], ["-0-"], ["#0"]];

    it.each(wayBack)("reports a way back for %j", (screen) => {
      expect(detectWayBack(screen)).toStrictEqual(BACK_ONLY);
    });

    it("lets a trailing dot sit outside the token", () => {
      expect(detectWayBack("0.")).toStrictEqual(BACK_ONLY);
    });

    it("lets a leading dot sit outside the token", () => {
      expect(detectWayBack(".0")).toStrictEqual(BACK_ONLY);
    });
  });

  describe("longer Number_Tokens", () => {
    const noWayBack: Array<[label: string, screen: string]> = [
      ["0.00, one token joined by a dot", "0.00"],
      ["1,0, one token joined by a comma", "1,0"],
      ["1.0, one token joined by a dot", "1.0"],
      ["10", "10"],
      ["100", "100"],
      ["000", "000"],
      ["the empty string", ""],
      ["a Devanagari zero (not an ASCII digit)", "\u0966"],
      ["1000 zeros in a row", "0".repeat(1000)],
    ];

    it.each(noWayBack)("reports no way back for %s", (_label, screen) => {
      expect(detectWayBack(screen)).toStrictEqual(NONE);
    });
  });

  describe("the offersWayBack flag", () => {
    const screens = [
      "",
      "0",
      "00",
      "0. Back\n00. Exit",
      "1. Send\n0. Back",
      "00:Main menu",
      "NGN 0.00",
      "Code A0B",
      "\uD8000",
    ];

    it.each(screens)("equals back || exit for %j", (screen) => {
      const result = detectWayBack(screen);

      expect(result.offersWayBack).toBe(result.back || result.exit);
    });
  });
});

describe("classifyInput properties", () => {
  // Inputs for the exact-match property. "0" and "00" are rare under random
  // strings, so they get their own heavy branch. Near misses include non-ASCII
  // zeros (Arabic-Indic, Devanagari and fullwidth), which must be "none".
  const keyInput: fc.Arbitrary<string> = fc.constantFrom("0", "00");
  const nearMissInput: fc.Arbitrary<string> = fc.constantFrom(
    "",
    " 0",
    "0 ",
    "000",
    "01",
    "10",
    "0\n",
    "\n0",
    "00 ",
    " 00",
    "0.",
    "0,0",
    "\u0660",
    "\u0966",
    "\uFF10",
  );
  // "0" or "00" with a non-empty adversarial prefix or suffix, so the result
  // never equals "0" or "00".
  const paddedKeyInput: fc.Arbitrary<string> = fc
    .tuple(keyInput, adversarialText.filter((text) => text.length > 0), fc.boolean())
    .map(([key, padding, asPrefix]) => (asPrefix ? padding + key : key + padding));
  const inputArb: fc.Arbitrary<string> = fc.oneof(
    { weight: 3, arbitrary: keyInput },
    { weight: 2, arbitrary: nearMissInput },
    { weight: 2, arbitrary: paddedKeyInput },
    { weight: 2, arbitrary: adversarialText },
  );

  // Feature: ussd-protocol, Property 32: Input classification is an exact match
  // Validates: Requirements 16.1, 16.2, 16.3, 16.4
  it("reports back only for \"0\", exit only for \"00\" and none for every other string", () => {
    fc.assert(
      fc.property(inputArb, (input) => {
        const expected: InputClass = input === "0" ? "back" : input === "00" ? "exit" : "none";

        expect(classifyInput(input)).toBe(expected);
      }),
      propertyParams,
    );
  });
});

describe("detectWayBack properties", () => {
  // First characters for a label: ASCII, Latin-1, Hausa, Igbo and Yoruba
  // letters, and one astral letter (MATHEMATICAL BOLD CAPITAL A).
  const letterPool: fc.Arbitrary<string> = fc.constantFrom(
    "a",
    "Z",
    "B",
    "m",
    "\u00e9",
    "\u00dc",
    "\u00f1",
    "\u0253",
    "\u0257",
    "\u0199",
    "\u1ecb",
    "\u1ecd",
    "\u1ee5",
    "\u1eb9",
    "\u1e63",
    "\u{1D400}",
  );
  // A label starts with a letter and may continue with anything, including
  // digits and zeros.
  const labelArb: fc.Arbitrary<string> = fc
    .tuple(letterPool, adversarialText)
    .map(([letter, tail]) => letter + tail);
  const screenArb: fc.Arbitrary<string> = fc.oneof(
    { weight: 3, arbitrary: adversarialText },
    { weight: 1, arbitrary: fc.constantFrom("", "1. Send", "NGN 5,000", "Acct 0012345678") },
  );

  // Feature: ussd-protocol, Property 33: Way-back added-option
  // Validates: Requirements 17.1, 17.2, 17.6
  it("reports a way back after a screen gains a 0 or 00 option with a letter label", () => {
    fc.assert(
      fc.property(fc.tuple(screenArb, labelArb), ([s, label]) => {
        const firstCodePoint = [...label][0];
        expect(firstCodePoint).toBeDefined();
        expect(/\p{L}/u.test(firstCodePoint ?? "")).toBe(true);

        const withBack = detectWayBack(s + "\n0. " + label);
        const withExit = detectWayBack(s + "\n00. " + label);

        expect(withBack.back).toBe(true);
        expect(withBack.offersWayBack).toBe(true);
        expect(withBack.offersWayBack).toBe(withBack.back || withBack.exit);
        expect(withExit.exit).toBe(true);
        expect(withExit.offersWayBack).toBe(true);
        expect(withExit.offersWayBack).toBe(withExit.back || withExit.exit);
      }),
      propertyParams,
    );
  });

  // Screen texts with no ASCII "0" at all: random text with every "0" removed,
  // digit-heavy strings from a pool without zero, menu-like screens, and a few
  // fixed anchors.
  const strip0 = (text: string): string => text.replaceAll("0", "");
  const noZeroText: fc.Arbitrary<string> = adversarialText.map(strip0);
  const noZeroDigitHeavy: fc.Arbitrary<string> = fc.string({
    unit: fc.constantFrom("1", "2", "3", "4", "5", "6", "7", "8", "9", ".", ",", " ", "\n", "a", "B", ":"),
  });
  const noZeroMenu: fc.Arbitrary<string> = fc
    .array(
      fc.constantFrom("1. Send", "2. Airtime", "98. More", "NGN 5,555", "Press 9 to go back"),
      { maxLength: 6 },
    )
    .map((lines) => lines.join("\n"));
  const noZeroScreenArb: fc.Arbitrary<string> = fc.oneof(
    { weight: 3, arbitrary: noZeroText },
    { weight: 3, arbitrary: noZeroDigitHeavy },
    { weight: 2, arbitrary: noZeroMenu },
    { weight: 1, arbitrary: fc.constantFrom("", "Press 9 for the main menu") },
  );

  // Feature: ussd-protocol, Property 34: Way-back requires a zero
  // Validates: Requirements 17.3, 17.7
  it("reports no way back for any screen that contains no 0 character", () => {
    fc.assert(
      fc.property(noZeroScreenArb, (s) => {
        expect(s.includes("0")).toBe(false);

        expect(detectWayBack(s)).toStrictEqual(NONE);

        // Counter-check, part of Property 34: the property is not vacuous.
        // Adding a back option to the same screen makes it report a way back.
        expect(detectWayBack(s + "\n0. Back").back).toBe(true);
      }),
      propertyParams,
    );
  });
});
