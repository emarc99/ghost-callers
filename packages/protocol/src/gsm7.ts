// GSM 03.38 default alphabet (3GPP TS 23.038): the two character sets that
// decide whether a USSD screen travels as GSM 7-bit text or falls back to
// UCS-2. This is a leaf module with no imports. The screen meter and the
// shared test generators read the same two sets, so they cannot disagree.
//
// Both sets hold Unicode code points, not septet values: "@" is U+0040 here
// even though its septet value in the alphabet is 0x00.

// The 127 characters of the default alphabet, in septet order (0x00..0x7F).
// ESC (0x1B) is left out because it is the escape code that reaches the
// extension table, not a character. LF and CR are in. The backtick (U+0060)
// is not in the alphabet at all.
const GSM7_BASIC_CHARS =
  "@\u00a3$\u00a5\u00e8\u00e9\u00f9\u00ec\u00f2\u00c7\n\u00d8\u00f8\r\u00c5\u00e5" +
  "\u0394_\u03a6\u0393\u039b\u03a9\u03a0\u03a8\u03a3\u0398\u039e" +      // 0x10..0x1A (0x1B ESC omitted)
  "\u00c6\u00e6\u00df\u00c9 !\"#\u00a4%&'()*+,-./0123456789:;<=>?" +     // 0x1C..0x3F
  "\u00a1ABCDEFGHIJKLMNOPQRSTUVWXYZ\u00c4\u00d6\u00d1\u00dc\u00a7" +     // 0x40..0x5F
  "\u00bfabcdefghijklmnopqrstuvwxyz\u00e4\u00f6\u00f1\u00fc\u00e0";      // 0x60..0x7F

// The 10 characters of the default extension table. Each is sent as ESC plus
// one more septet, which is why a screen meter charges them 2 septets. They
// are form feed (U+000C), ^, {, }, \, [, ~, ], | and the euro sign (U+20AC).
// None of them is in the basic set.
const GSM7_EXTENSION_CHARS = "\f^{}\\[~]|\u20ac"; // FF, ^, {, }, \, [, ~, ], |, euro sign

// Array.from over a string walks code points, so this stays correct if a
// table ever gains a character outside the Basic Multilingual Plane. The -1
// fallback only satisfies noUncheckedIndexedAccess: it can't happen for a
// character taken from a string, and -1 is not a code point.
const toCodePointSet = (chars: string): ReadonlySet<number> =>
  new Set(Array.from(chars, (ch) => ch.codePointAt(0) ?? -1));

/** The 127 basic-set characters of the GSM 03.38 alphabet, as code points. Excludes ESC (U+001B). */
export const GSM7_BASIC_SET: ReadonlySet<number> = toCodePointSet(GSM7_BASIC_CHARS);

/** The 10 extension-table characters of the GSM 03.38 alphabet, as code points. */
export const GSM7_EXTENSION_SET: ReadonlySet<number> = toCodePointSet(GSM7_EXTENSION_CHARS);

/** True when `codePoint` is one of the 127 basic-set characters. */
export function isGsm7BasicCodePoint(codePoint: number): boolean {
  return GSM7_BASIC_SET.has(codePoint);
}

/** True when `codePoint` is one of the 10 extension-set characters. */
export function isGsm7ExtensionCodePoint(codePoint: number): boolean {
  return GSM7_EXTENSION_SET.has(codePoint);
}

/**
 * True when every code point of `text` is in the basic set or the extension
 * set. The empty string is GSM-7 text. A single character outside both sets,
 * such as the naira sign, a curly quote, an emoji or a lone surrogate, makes
 * the whole string non-GSM-7.
 */
export function isGsm7Text(text: string): boolean {
  // for...of walks code points: a surrogate pair is one step, and a lone
  // surrogate is a step of its own whose code point is the surrogate value,
  // which is in neither set.
  for (const ch of text) {
    const codePoint = ch.codePointAt(0) ?? -1;
    if (!isGsm7BasicCodePoint(codePoint) && !isGsm7ExtensionCodePoint(codePoint)) {
      return false;
    }
  }
  return true;
}
