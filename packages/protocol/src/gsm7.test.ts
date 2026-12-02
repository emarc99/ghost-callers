// Table-pinning tests for the GSM 03.38 character sets in gsm7.ts.
//
// Validates: Requirements 10.8, 10.9, 10.10, 10.11, 10.12.
//
// These tests are the only guard against a wrong entry in the two tables. The
// screen meter and the GSM-7 / UCS-2 agreement property read the same two
// sets, so a corrupted entry would make both sides agree on the wrong answer
// and no property test would notice. The expected tables below are therefore
// typed out by hand, one row per septet, from the Unicode mapping file
// GSM0338.TXT (https://www.unicode.org/Public/MAPPINGS/ETSI/GSM0338.TXT),
// which maps the default alphabet of 3GPP TS 23.038 section 6.2.1 and its
// extension table to Unicode. They are not derived from the string literals in
// gsm7.ts, which the module does not export anyway.
//
// Septet 0x09 is capital C-cedilla, U+00C7: the glyph the TS 23.038 table
// shows there, and the one design.md follows. GSM0338.TXT maps 0x09 to small
// c-cedilla, U+00E7, on the reading that the small letter was intended. We
// keep U+00C7. U+00E7 is in neither set, and DOCUMENTED_NON_MEMBERS pins that,
// so a decision to accept it (in place of U+00C7 or as well as it) means
// editing this file on purpose, and the 127 count of Requirement 10.9 with it.

import { describe, expect, it } from "vitest";
import {
  GSM7_BASIC_SET,
  GSM7_EXTENSION_SET,
  isGsm7BasicCodePoint,
  isGsm7ExtensionCodePoint,
  isGsm7Text,
} from "./gsm7.js";

/**
 * One table row: the septet, the Unicode code point and the Unicode character
 * name. For the extension table the septet is the one that follows ESC.
 */
type TableEntry = readonly [septet: number, codePoint: number, name: string];

/** A code point with its Unicode name, for the tests that check one character at a time. */
type NamedCodePoint = readonly [codePoint: number, name: string];

/** A labelled string for the isGsm7Text anchors. */
type TextAnchor = readonly [label: string, text: string];

// The 127 characters of the default alphabet, septets 0x00..0x7F. ESC (0x1B)
// has no row: it is the escape into the extension table, not a character.
const EXPECTED_BASIC: readonly TableEntry[] = [
  // 0x00..0x0F
  [0x00, 0x0040, "COMMERCIAL AT"],
  [0x01, 0x00a3, "POUND SIGN"],
  [0x02, 0x0024, "DOLLAR SIGN"],
  [0x03, 0x00a5, "YEN SIGN"],
  [0x04, 0x00e8, "LATIN SMALL LETTER E WITH GRAVE"],
  [0x05, 0x00e9, "LATIN SMALL LETTER E WITH ACUTE"],
  [0x06, 0x00f9, "LATIN SMALL LETTER U WITH GRAVE"],
  [0x07, 0x00ec, "LATIN SMALL LETTER I WITH GRAVE"],
  [0x08, 0x00f2, "LATIN SMALL LETTER O WITH GRAVE"],
  [0x09, 0x00c7, "LATIN CAPITAL LETTER C WITH CEDILLA"], // not U+00E7, see the header
  [0x0a, 0x000a, "LINE FEED"],
  [0x0b, 0x00d8, "LATIN CAPITAL LETTER O WITH STROKE"],
  [0x0c, 0x00f8, "LATIN SMALL LETTER O WITH STROKE"],
  [0x0d, 0x000d, "CARRIAGE RETURN"],
  [0x0e, 0x00c5, "LATIN CAPITAL LETTER A WITH RING ABOVE"],
  [0x0f, 0x00e5, "LATIN SMALL LETTER A WITH RING ABOVE"],
  // 0x10..0x1F, without 0x1B
  [0x10, 0x0394, "GREEK CAPITAL LETTER DELTA"],
  [0x11, 0x005f, "LOW LINE"],
  [0x12, 0x03a6, "GREEK CAPITAL LETTER PHI"],
  [0x13, 0x0393, "GREEK CAPITAL LETTER GAMMA"],
  [0x14, 0x039b, "GREEK CAPITAL LETTER LAMDA"],
  [0x15, 0x03a9, "GREEK CAPITAL LETTER OMEGA"],
  [0x16, 0x03a0, "GREEK CAPITAL LETTER PI"],
  [0x17, 0x03a8, "GREEK CAPITAL LETTER PSI"],
  [0x18, 0x03a3, "GREEK CAPITAL LETTER SIGMA"],
  [0x19, 0x0398, "GREEK CAPITAL LETTER THETA"],
  [0x1a, 0x039e, "GREEK CAPITAL LETTER XI"],
  [0x1c, 0x00c6, "LATIN CAPITAL LETTER AE"],
  [0x1d, 0x00e6, "LATIN SMALL LETTER AE"],
  [0x1e, 0x00df, "LATIN SMALL LETTER SHARP S"],
  [0x1f, 0x00c9, "LATIN CAPITAL LETTER E WITH ACUTE"],
  // 0x20..0x2F
  [0x20, 0x0020, "SPACE"],
  [0x21, 0x0021, "EXCLAMATION MARK"],
  [0x22, 0x0022, "QUOTATION MARK"],
  [0x23, 0x0023, "NUMBER SIGN"],
  [0x24, 0x00a4, "CURRENCY SIGN"],
  [0x25, 0x0025, "PERCENT SIGN"],
  [0x26, 0x0026, "AMPERSAND"],
  [0x27, 0x0027, "APOSTROPHE"],
  [0x28, 0x0028, "LEFT PARENTHESIS"],
  [0x29, 0x0029, "RIGHT PARENTHESIS"],
  [0x2a, 0x002a, "ASTERISK"],
  [0x2b, 0x002b, "PLUS SIGN"],
  [0x2c, 0x002c, "COMMA"],
  [0x2d, 0x002d, "HYPHEN-MINUS"],
  [0x2e, 0x002e, "FULL STOP"],
  [0x2f, 0x002f, "SOLIDUS"],
  // 0x30..0x3F
  [0x30, 0x0030, "DIGIT ZERO"],
  [0x31, 0x0031, "DIGIT ONE"],
  [0x32, 0x0032, "DIGIT TWO"],
  [0x33, 0x0033, "DIGIT THREE"],
  [0x34, 0x0034, "DIGIT FOUR"],
  [0x35, 0x0035, "DIGIT FIVE"],
  [0x36, 0x0036, "DIGIT SIX"],
  [0x37, 0x0037, "DIGIT SEVEN"],
  [0x38, 0x0038, "DIGIT EIGHT"],
  [0x39, 0x0039, "DIGIT NINE"],
  [0x3a, 0x003a, "COLON"],
  [0x3b, 0x003b, "SEMICOLON"],
  [0x3c, 0x003c, "LESS-THAN SIGN"],
  [0x3d, 0x003d, "EQUALS SIGN"],
  [0x3e, 0x003e, "GREATER-THAN SIGN"],
  [0x3f, 0x003f, "QUESTION MARK"],
  // 0x40..0x4F
  [0x40, 0x00a1, "INVERTED EXCLAMATION MARK"],
  [0x41, 0x0041, "LATIN CAPITAL LETTER A"],
  [0x42, 0x0042, "LATIN CAPITAL LETTER B"],
  [0x43, 0x0043, "LATIN CAPITAL LETTER C"],
  [0x44, 0x0044, "LATIN CAPITAL LETTER D"],
  [0x45, 0x0045, "LATIN CAPITAL LETTER E"],
  [0x46, 0x0046, "LATIN CAPITAL LETTER F"],
  [0x47, 0x0047, "LATIN CAPITAL LETTER G"],
  [0x48, 0x0048, "LATIN CAPITAL LETTER H"],
  [0x49, 0x0049, "LATIN CAPITAL LETTER I"],
  [0x4a, 0x004a, "LATIN CAPITAL LETTER J"],
  [0x4b, 0x004b, "LATIN CAPITAL LETTER K"],
  [0x4c, 0x004c, "LATIN CAPITAL LETTER L"],
  [0x4d, 0x004d, "LATIN CAPITAL LETTER M"],
  [0x4e, 0x004e, "LATIN CAPITAL LETTER N"],
  [0x4f, 0x004f, "LATIN CAPITAL LETTER O"],
  // 0x50..0x5F
  [0x50, 0x0050, "LATIN CAPITAL LETTER P"],
  [0x51, 0x0051, "LATIN CAPITAL LETTER Q"],
  [0x52, 0x0052, "LATIN CAPITAL LETTER R"],
  [0x53, 0x0053, "LATIN CAPITAL LETTER S"],
  [0x54, 0x0054, "LATIN CAPITAL LETTER T"],
  [0x55, 0x0055, "LATIN CAPITAL LETTER U"],
  [0x56, 0x0056, "LATIN CAPITAL LETTER V"],
  [0x57, 0x0057, "LATIN CAPITAL LETTER W"],
  [0x58, 0x0058, "LATIN CAPITAL LETTER X"],
  [0x59, 0x0059, "LATIN CAPITAL LETTER Y"],
  [0x5a, 0x005a, "LATIN CAPITAL LETTER Z"],
  [0x5b, 0x00c4, "LATIN CAPITAL LETTER A WITH DIAERESIS"],
  [0x5c, 0x00d6, "LATIN CAPITAL LETTER O WITH DIAERESIS"],
  [0x5d, 0x00d1, "LATIN CAPITAL LETTER N WITH TILDE"],
  [0x5e, 0x00dc, "LATIN CAPITAL LETTER U WITH DIAERESIS"],
  [0x5f, 0x00a7, "SECTION SIGN"],
  // 0x60..0x6F
  [0x60, 0x00bf, "INVERTED QUESTION MARK"],
  [0x61, 0x0061, "LATIN SMALL LETTER A"],
  [0x62, 0x0062, "LATIN SMALL LETTER B"],
  [0x63, 0x0063, "LATIN SMALL LETTER C"],
  [0x64, 0x0064, "LATIN SMALL LETTER D"],
  [0x65, 0x0065, "LATIN SMALL LETTER E"],
  [0x66, 0x0066, "LATIN SMALL LETTER F"],
  [0x67, 0x0067, "LATIN SMALL LETTER G"],
  [0x68, 0x0068, "LATIN SMALL LETTER H"],
  [0x69, 0x0069, "LATIN SMALL LETTER I"],
  [0x6a, 0x006a, "LATIN SMALL LETTER J"],
  [0x6b, 0x006b, "LATIN SMALL LETTER K"],
  [0x6c, 0x006c, "LATIN SMALL LETTER L"],
  [0x6d, 0x006d, "LATIN SMALL LETTER M"],
  [0x6e, 0x006e, "LATIN SMALL LETTER N"],
  [0x6f, 0x006f, "LATIN SMALL LETTER O"],
  // 0x70..0x7F
  [0x70, 0x0070, "LATIN SMALL LETTER P"],
  [0x71, 0x0071, "LATIN SMALL LETTER Q"],
  [0x72, 0x0072, "LATIN SMALL LETTER R"],
  [0x73, 0x0073, "LATIN SMALL LETTER S"],
  [0x74, 0x0074, "LATIN SMALL LETTER T"],
  [0x75, 0x0075, "LATIN SMALL LETTER U"],
  [0x76, 0x0076, "LATIN SMALL LETTER V"],
  [0x77, 0x0077, "LATIN SMALL LETTER W"],
  [0x78, 0x0078, "LATIN SMALL LETTER X"],
  [0x79, 0x0079, "LATIN SMALL LETTER Y"],
  [0x7a, 0x007a, "LATIN SMALL LETTER Z"],
  [0x7b, 0x00e4, "LATIN SMALL LETTER A WITH DIAERESIS"],
  [0x7c, 0x00f6, "LATIN SMALL LETTER O WITH DIAERESIS"],
  [0x7d, 0x00f1, "LATIN SMALL LETTER N WITH TILDE"],
  [0x7e, 0x00fc, "LATIN SMALL LETTER U WITH DIAERESIS"],
  [0x7f, 0x00e0, "LATIN SMALL LETTER A WITH GRAVE"],
];

// The 10 characters of the default extension table. Each is sent as ESC plus
// the septet in the first column.
const EXPECTED_EXTENSION: readonly TableEntry[] = [
  [0x0a, 0x000c, "FORM FEED"],
  [0x14, 0x005e, "CIRCUMFLEX ACCENT"], // ^
  [0x28, 0x007b, "LEFT CURLY BRACKET"], // {
  [0x29, 0x007d, "RIGHT CURLY BRACKET"], // }
  [0x2f, 0x005c, "REVERSE SOLIDUS"], // backslash
  [0x3c, 0x005b, "LEFT SQUARE BRACKET"], // [
  [0x3d, 0x007e, "TILDE"], // ~
  [0x3e, 0x005d, "RIGHT SQUARE BRACKET"], // ]
  [0x40, 0x007c, "VERTICAL LINE"], // |
  [0x65, 0x20ac, "EURO SIGN"],
];

// Code points that a reader might expect in a table and that must stay out of
// both sets. The first two are Requirement 10.11. The third is a decision that
// a future edit should have to make on purpose (see the header).
const DOCUMENTED_NON_MEMBERS: readonly NamedCodePoint[] = [
  // The escape code that reaches the extension table. It is not a character.
  [0x001b, "ESCAPE"],
  // The alphabet has no backtick: septet 0x60 is the inverted question mark.
  [0x0060, "GRAVE ACCENT"],
  // GSM0338.TXT's reading of septet 0x09. We keep capital U+00C7 there.
  [0x00e7, "LATIN SMALL LETTER C WITH CEDILLA"],
];

// LF and CR are control characters that the basic set includes (Requirement 10.12).
const LINE_BREAKS: readonly NamedCodePoint[] = [
  [0x000a, "LINE FEED"],
  [0x000d, "CARRIAGE RETURN"],
];

// Editors and LLM output often put these in place of plain ', ", ... and -.
// None is in either set, so each one switches a whole screen to UCS-2.
const SMART_PUNCTUATION: readonly NamedCodePoint[] = [
  [0x2018, "LEFT SINGLE QUOTATION MARK"],
  [0x2019, "RIGHT SINGLE QUOTATION MARK"],
  [0x201c, "LEFT DOUBLE QUOTATION MARK"],
  [0x201d, "RIGHT DOUBLE QUOTATION MARK"],
  [0x2026, "HORIZONTAL ELLIPSIS"],
  [0x2013, "EN DASH"],
  [0x2014, "EM DASH"],
];

const NAIRA_SIGN = "\u20a6"; // U+20A6
const WAVING_HAND = "\u{1f44b}"; // U+1F44B, outside the BMP: a surrogate pair in UTF-16

const GSM7_ANCHORS: readonly TextAnchor[] = [
  ["the empty string", ""],
  ["an amount with a comma separator", "NGN 5,000"],
  ["braces, which are extension characters", "{PIN}"],
  ["the plain ASCII forms of smart punctuation", "It's \"ok\" - sent..."],
];

const NON_GSM7_ANCHORS: readonly TextAnchor[] = [
  ["the naira sign (U+20A6) in an amount", `${NAIRA_SIGN}5,000`],
  ["an emoji (U+1F44B), a code point outside the BMP", `Hi ${WAVING_HAND}`],
  ["a lone high surrogate", "\ud800"],
  ["a lone low surrogate", "\udc00"],
  ["a lone high surrogate inside GSM-7 text", "NGN \ud800 5,000"],
  ["a lone low surrogate after GSM-7 text", "{PIN}\udc00"],
];

const hex = (value: number, width: number): string =>
  value.toString(16).toUpperCase().padStart(width, "0");

const formatCodePoint = (codePoint: number): string => `U+${hex(codePoint, 4)}`;

const describeEntry = ([septet, codePoint, name]: TableEntry): string =>
  `${formatCodePoint(codePoint)} ${name} (septet 0x${hex(septet, 2)})`;

const codePointsOf = (entries: readonly TableEntry[]): ReadonlySet<number> =>
  new Set(entries.map(([, codePoint]) => codePoint));

const EXPECTED_BASIC_SET = codePointsOf(EXPECTED_BASIC);
const EXPECTED_EXTENSION_SET = codePointsOf(EXPECTED_EXTENSION);

/** The characters of a table joined into one string. */
const joinChars = (entries: readonly TableEntry[]): string =>
  entries.map(([, codePoint]) => String.fromCodePoint(codePoint)).join("");

/**
 * Compares a set from gsm7.ts with an expected table. Both lists are empty
 * when the set holds exactly the expected code points. Otherwise they name
 * which entries are missing and which code points should not be there.
 */
function compareWithExpected(actual: ReadonlySet<number>, expected: readonly TableEntry[]) {
  const listed = codePointsOf(expected);
  return {
    missing: expected.filter(([, codePoint]) => !actual.has(codePoint)).map(describeEntry),
    unexpected: [...actual].filter((codePoint) => !listed.has(codePoint)).map(formatCodePoint),
  };
}

describe("GSM 03.38 character tables", () => {
  // Guards the hand-typed tables above against a typo in this file, so a slip
  // here shows up as this failure and not as a confusing diff in the tests below.
  it("has well-formed expected tables: septets 0x00..0x7F without ESC, no repeated code point", () => {
    const allButEsc = Array.from({ length: 0x80 }, (_, septet) => septet).filter(
      (septet) => septet !== 0x1b,
    );
    expect(EXPECTED_BASIC.map(([septet]) => septet)).toEqual(allButEsc);
    expect(EXPECTED_BASIC_SET.size).toBe(EXPECTED_BASIC.length);
    expect(EXPECTED_EXTENSION_SET.size).toBe(EXPECTED_EXTENSION.length);
  });

  // Requirement 10.9
  it("has exactly 127 basic code points and 10 extension code points", () => {
    expect(GSM7_BASIC_SET.size).toBe(127);
    expect(GSM7_EXTENSION_SET.size).toBe(10);
  });

  it("holds exactly the characters of the default alphabet: none missing, none extra", () => {
    expect(compareWithExpected(GSM7_BASIC_SET, EXPECTED_BASIC)).toEqual({
      missing: [],
      unexpected: [],
    });
  });

  it("holds exactly the ten characters of the default extension table: none missing, none extra", () => {
    expect(compareWithExpected(GSM7_EXTENSION_SET, EXPECTED_EXTENSION)).toEqual({
      missing: [],
      unexpected: [],
    });
  });

  // Requirement 10.10
  it("shares no code point between the basic set and the extension set", () => {
    const shared = [...GSM7_BASIC_SET].filter((codePoint) => GSM7_EXTENSION_SET.has(codePoint));
    expect(shared.map(formatCodePoint)).toEqual([]);
  });

  // Requirement 10.11 for ESC and the backtick; U+00E7 is a documented decision (see the header).
  for (const [codePoint, name] of DOCUMENTED_NON_MEMBERS) {
    it(`keeps ${formatCodePoint(codePoint)} ${name} out of both sets`, () => {
      expect(GSM7_BASIC_SET.has(codePoint)).toBe(false);
      expect(GSM7_EXTENSION_SET.has(codePoint)).toBe(false);
      expect(isGsm7BasicCodePoint(codePoint)).toBe(false);
      expect(isGsm7ExtensionCodePoint(codePoint)).toBe(false);
    });
  }

  // Requirement 10.12
  for (const [codePoint, name] of LINE_BREAKS) {
    it(`counts ${formatCodePoint(codePoint)} ${name} as a basic character, not an extension one`, () => {
      expect(GSM7_BASIC_SET.has(codePoint)).toBe(true);
      expect(isGsm7BasicCodePoint(codePoint)).toBe(true);
      expect(GSM7_EXTENSION_SET.has(codePoint)).toBe(false);
      expect(isGsm7ExtensionCodePoint(codePoint)).toBe(false);
    });
  }

  // Form feed, ^ { } backslash [ ~ ] | and the euro sign.
  for (const [, codePoint, name] of EXPECTED_EXTENSION) {
    it(`treats ${formatCodePoint(codePoint)} ${name} as extension-only, not basic`, () => {
      expect(GSM7_EXTENSION_SET.has(codePoint)).toBe(true);
      expect(isGsm7ExtensionCodePoint(codePoint)).toBe(true);
      expect(GSM7_BASIC_SET.has(codePoint)).toBe(false);
      expect(isGsm7BasicCodePoint(codePoint)).toBe(false);
    });
  }

  // The eight ASCII symbols that the alphabet reaches only through ESC. They are
  // written here as literal characters, so this check stays true even if the
  // expected table above were edited by mistake.
  it("keeps ^ { } \\ [ ] ~ | out of the basic set and in the extension set", () => {
    const symbols = Array.from("^{}\\[]~|", (ch) => ch.codePointAt(0) ?? -1);
    expect(symbols).toHaveLength(8);
    for (const codePoint of symbols) {
      expect(GSM7_BASIC_SET.has(codePoint), formatCodePoint(codePoint)).toBe(false);
      expect(GSM7_EXTENSION_SET.has(codePoint), formatCodePoint(codePoint)).toBe(true);
    }
  });

  // Requirement 10.8
  it("answers the membership checks exactly as the sets do, for every code point", () => {
    const disagreements: string[] = [];
    for (let codePoint = 0; codePoint <= 0x10ffff; codePoint++) {
      if (isGsm7BasicCodePoint(codePoint) !== GSM7_BASIC_SET.has(codePoint)) {
        disagreements.push(`isGsm7BasicCodePoint(${formatCodePoint(codePoint)})`);
      }
      if (isGsm7ExtensionCodePoint(codePoint) !== GSM7_EXTENSION_SET.has(codePoint)) {
        disagreements.push(`isGsm7ExtensionCodePoint(${formatCodePoint(codePoint)})`);
      }
    }
    expect(disagreements).toEqual([]);
  });
});

describe("isGsm7Text", () => {
  // Requirement 10.8
  for (const [label, text] of GSM7_ANCHORS) {
    it(`accepts ${label}`, () => {
      expect(isGsm7Text(text)).toBe(true);
    });
  }

  it("accepts a string of every basic character and a string of every extension character", () => {
    expect(isGsm7Text(joinChars(EXPECTED_BASIC))).toBe(true);
    expect(isGsm7Text(joinChars(EXPECTED_EXTENSION))).toBe(true);
  });

  for (const [label, text] of NON_GSM7_ANCHORS) {
    it(`rejects ${label}`, () => {
      expect(isGsm7Text(text)).toBe(false);
    });
  }

  for (const [codePoint, name] of SMART_PUNCTUATION) {
    it(`rejects ${formatCodePoint(codePoint)} ${name}, alone and inside GSM-7 text`, () => {
      const character = String.fromCodePoint(codePoint);
      expect(isGsm7Text(character)).toBe(false);
      expect(isGsm7Text(`Sent${character}`)).toBe(false);
    });
  }

  for (const [codePoint, name] of DOCUMENTED_NON_MEMBERS) {
    it(`rejects ${formatCodePoint(codePoint)} ${name}`, () => {
      expect(isGsm7Text(String.fromCodePoint(codePoint))).toBe(false);
    });
  }
});
