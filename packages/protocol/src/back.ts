// Back and exit keys on a USSD screen. The caller loop and the evidence
// package both use this module, so they treat "0" and "00" the same way. It
// answers two questions: is this input the back key or the exit key, and does
// this screen offer either key.
//
// The screen check errs toward finding a way back. The no_way_back
// measurement is recorded only when a screen offers neither key, so an
// ambiguous screen costs a missed measurement and never a false receipt.
//
// Leaf module: it imports nothing. Both functions return a value for every
// string and never throw, so they return plain values and not a Result.

/** What an input means to a menu: the back key, the exit key, or neither. */
export type InputClass = "back" | "exit" | "none";

/**
 * Classifies one input. The match is exact: only "0" is back and only "00" is
 * exit. The empty string, " 0", "0 ", "000" and "01" are all "none".
 */
export function classifyInput(input: string): InputClass {
  if (input === "0") {
    return "back";
  }
  if (input === "00") {
    return "exit";
  }
  return "none";
}

/** Which of the two keys a screen offers. */
export interface WayBack {
  /** The screen offers the back key "0". */
  readonly back: boolean;
  /** The screen offers the exit key "00". */
  readonly exit: boolean;
  /** The screen offers at least one of the two keys: `back || exit`. */
  readonly offersWayBack: boolean;
}

// A letter directly beside a token means the digits belong to a word or a
// code ("A0B"), not to a key. Each regex tests the one code point that touches
// the token: the last code point of the text before it, or the first one of
// the text after it. Two UTF-16 units are enough to hold one code point, so
// callers pass a slice of at most two. The u flag makes the engine read a
// surrogate pair as one code point, so a letter outside the Basic Multilingual
// Plane counts as a letter, and read a lone surrogate as a character that is
// not a letter. An empty slice (the start or the end of the text) is not a
// letter either. Neither regex is global or sticky, so test() keeps no state.
const LETTER_AT_END = /\p{L}$/u;
const LETTER_AT_START = /^\p{L}/u;

/** True when the code point that ends right before `index` is a letter. */
const isLetterBefore = (text: string, index: number): boolean =>
  LETTER_AT_END.test(text.slice(Math.max(0, index - 2), index));

/** True when the code point that starts at `index` is a letter. */
const isLetterAt = (text: string, index: number): boolean =>
  LETTER_AT_START.test(text.slice(index, index + 2));

/**
 * Reports whether a screen offers the back key "0", the exit key "00", or
 * both.
 *
 * A key is a Number_Token equal to "0" or "00" with no letter directly before
 * or after it. The start and the end of the text count as non-letters, and so
 * do punctuation, spaces and line breaks. So "1. Send\n0. Back", "00:Main
 * menu", "98.More 0.Back" and "Press 0 to go back" all offer a way back, while
 * "NGN 0.00", "NGN 5,000", "Acct 0012345678", "10. Help" and "Code A0B" do
 * not.
 *
 * The tokens are found first and their neighbours checked second. One regex
 * with a lookbehind for the letter would also match the second "0" of "A00":
 * the lookbehind fails at the first "0", but the second "0" follows a "0" and
 * not a letter.
 */
export function detectWayBack(screenText: string): WayBack {
  let back = false;
  let exit = false;
  // A Number_Token is a maximal run of ASCII digits. A single "." or "," joins
  // the run only when a digit sits directly on both sides, so "0", "00",
  // "0.00" and "5,000" are each one token, while the "." in "10. Help" and the
  // trailing "." in "0." join nothing. \d matches only 0-9 in JavaScript, so
  // digits from other scripts never form a token. The literal sits inside the
  // function so that every call gets its own global regex object.
  for (const match of screenText.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const token = match[0];
    if (token !== "0" && token !== "00") {
      continue;
    }
    const start = match.index;
    const end = start + token.length;
    if (isLetterBefore(screenText, start) || isLetterAt(screenText, end)) {
      continue;
    }
    if (token === "0") {
      back = true;
    } else {
      exit = true;
    }
  }
  return { back, exit, offersWayBack: back || exit };
}
