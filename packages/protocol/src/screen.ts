// Screen_Meter: the one shared measurement of how long a USSD screen is. The
// bank, the phone and the evidence package all call it, so they can't disagree
// about whether a reply is over the limit.
//
// A handset sends a screen as GSM 7-bit text when every character is in the
// GSM 03.38 default alphabet. A single character outside it (the naira sign, a
// curly quote, an ellipsis, an en or em dash, an emoji) switches the whole
// screen to UCS-2, which roughly halves the room. The meter decides the
// encoding first, counts in that encoding's unit, then compares the count with
// that encoding's limit.
//
// Only the screen text is measured. The `CON ` / `END ` prefix is not shown on
// the handset, so it never counts.
//
// Both functions are pure and total. The limits are an argument, never a
// constant inside the logic, so each simulated network can bring its own. This
// module imports ./gsm7.js and, for a type only, ./reply.js.

import { isGsm7BasicCodePoint, isGsm7ExtensionCodePoint } from "./gsm7.js";
import type { UssdReply } from "./reply.js";

/**
 * How a screen travels: `gsm7` when every character is in the GSM 03.38
 * alphabet, `ucs2` when at least one is not.
 */
export type Encoding = "gsm7" | "ucs2";

/**
 * The screen ceilings. `gsm7Septets` applies to a `gsm7` screen and `ucs2Units`
 * to a `ucs2` screen. A resolved protocol config extends this type, so it can
 * be passed anywhere limits are expected.
 */
export interface ScreenLimits {
  readonly gsm7Septets: number;
  readonly ucs2Units: number;
}

/**
 * The default ceilings, and the only place in the package source where these
 * two numbers are written. `gsm7Septets` is the GSM 7-bit packed USSD payload
 * ceiling. `ucs2Units` is the UCS-2 ceiling, about half as large because each
 * UTF-16 code unit takes 2 bytes. The default protocol config spreads this
 * object, so the two defaults can't drift apart. The object is frozen so no
 * caller can change the default for everyone else.
 */
export const DEFAULT_SCREEN_LIMITS: ScreenLimits = Object.freeze({
  gsm7Septets: 182,
  ucs2Units: 80,
});

/** The result of measuring one screen. */
export interface ScreenMeasurement {
  /** `gsm7` when every character is in the GSM 03.38 alphabet, otherwise `ucs2`. */
  readonly encoding: Encoding;
  /** Septets for `gsm7`, UTF-16 code units for `ucs2`. */
  readonly length: number;
  /** The ceiling that applies to `encoding`. */
  readonly limit: number;
  /** `length > limit`. A screen of exactly `limit` is not over. */
  readonly overLimit: boolean;
  /**
   * The distinct characters outside the GSM 03.38 alphabet, in order of first
   * occurrence. Empty for a `gsm7` screen. Each entry is one code point, so an
   * emoji is a two-unit string and a lone surrogate is a one-unit string.
   */
  readonly nonGsm7: readonly string[];
}

// Septets one character costs on the wire. A character from the extension
// table is sent as the escape code followed by one more septet.
const BASIC_SEPTETS = 1;
const EXTENSION_SEPTETS = 2;

/**
 * Measures `text` as the handset would show it.
 *
 * - `gsm7`: every code point is in the basic or extension set. `length` is the
 *   septet count, 1 per basic character and 2 per extension character (`{ } [
 *   ] ~ \ | ^`, the euro sign and form feed). The empty string is `gsm7` with
 *   length 0.
 * - `ucs2`: at least one code point is outside both sets. `length` is
 *   `text.length`, the UTF-16 code units of the whole text, so an emoji costs 2
 *   and a lone surrogate costs 1.
 *
 * `limit` is the ceiling for the chosen encoding, read from `limits` (the
 * defaults when omitted), and `overLimit` is `length > limit`.
 *
 * Never throws, whatever string it is given.
 */
export function measureScreen(
  text: string,
  limits: ScreenLimits = DEFAULT_SCREEN_LIMITS,
): ScreenMeasurement {
  // One pass serves both encodings: it counts septets as it goes and collects
  // every character outside both sets. The septet count is only read when that
  // collection stays empty.
  let septets = 0;
  // A Set keeps first-occurrence order and drops repeats.
  const nonGsm7 = new Set<string>();

  // for...of walks code points: a surrogate pair is one step (one astral
  // character) and a lone surrogate is a step of its own.
  for (const ch of text) {
    // A step is never empty, so the fallback can't happen. It only satisfies
    // noUncheckedIndexedAccess, and -1 is in neither set, so it would be
    // recorded as non-GSM-7.
    const codePoint = ch.codePointAt(0) ?? -1;
    if (isGsm7BasicCodePoint(codePoint)) {
      septets += BASIC_SEPTETS;
    } else if (isGsm7ExtensionCodePoint(codePoint)) {
      septets += EXTENSION_SEPTETS;
    } else {
      nonGsm7.add(ch);
    }
  }

  const encoding: Encoding = nonGsm7.size === 0 ? "gsm7" : "ucs2";
  const length = encoding === "gsm7" ? septets : text.length;
  const limit = encoding === "gsm7" ? limits.gsm7Septets : limits.ucs2Units;

  return { encoding, length, limit, overLimit: length > limit, nonGsm7: [...nonGsm7] };
}

/**
 * Measures a parsed reply. Only `reply.screenText` is measured: the `CON ` or
 * `END ` prefix is not on the handset's screen and does not count.
 */
export function measureReply(reply: UssdReply, limits?: ScreenLimits): ScreenMeasurement {
  // An omitted `limits` reaches measureScreen as undefined, which takes the
  // default there, so the default is applied in one place only.
  return measureScreen(reply.screenText, limits);
}
