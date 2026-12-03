import { classifyInput } from "@ghost-callers/protocol";
import type { StepRecord } from "@ghost-callers/phone";

/**
 * Internal measurement helpers for the evidence collector and, through the
 * package root, the report. Every helper is pure and total. Nothing here reads
 * screen wording that belongs to one service: the helpers work from screen text
 * and the Africa's Talking `0` / `00` convention only.
 */

const PIN_MASK = "****";
const SCREEN_LABEL_CODE_POINTS = 40;
const BLANK_LABEL = "(blank)";
const OPTION_LINE = /^ *(\d{1,2})[.):]/;
const ONLY_DIGITS = /^[0-9]+$/;

function isAsciiDigitAt(text: string, index: number): boolean {
  if (index < 0 || index >= text.length) {
    return false;
  }
  const code = text.charCodeAt(index);
  return code >= 48 && code <= 57;
}

/**
 * Start indexes of every Standalone_Digit_Run of `digits` in `text`: an
 * occurrence with no ASCII digit directly before or after it. Occurrences are
 * returned left to right and never overlap. An empty `digits` has none.
 */
function standaloneRunStarts(text: string, digits: string): readonly number[] {
  if (digits === "") {
    return [];
  }
  const starts: number[] = [];
  let from = 0;
  for (;;) {
    const at = text.indexOf(digits, from);
    if (at === -1) {
      break;
    }
    const end = at + digits.length;
    if (!isAsciiDigitAt(text, at - 1) && !isAsciiDigitAt(text, end)) {
      starts.push(at);
      from = end;
    } else {
      from = at + 1;
    }
  }
  return starts;
}

/** True when `text` holds `digits` as a Standalone_Digit_Run. False for an empty `digits`. */
export function holdsStandaloneDigitRun(text: string, digits: string): boolean {
  return standaloneRunStarts(text, digits).length > 0;
}

/**
 * PIN_Mask: replace every Standalone_Digit_Run of the `pin` fact with `****`.
 * The text is unchanged when there is no non-empty pin.
 */
export function pinMask(text: string, pin: string | undefined): string {
  if (pin === undefined || pin === "") {
    return text;
  }
  const starts = standaloneRunStarts(text, pin);
  if (starts.length === 0) {
    return text;
  }
  let out = "";
  let cursor = 0;
  for (const start of starts) {
    out += text.slice(cursor, start) + PIN_MASK;
    cursor = start + pin.length;
  }
  return out + text.slice(cursor);
}

/**
 * Screen_Label: the first non-empty line of a screen text, trimmed, cut to 40
 * code points, then PIN-masked; `(blank)` when no line has any text.
 */
export function screenLabel(text: string, pin: string | undefined): string {
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (trimmed !== "") {
      // Mask before cutting so a cut through the PIN cannot leave part of it.
      const cut = Array.from(pinMask(trimmed, pin)).slice(0, SCREEN_LABEL_CODE_POINTS).join("");
      return pinMask(cut, pin);
    }
  }
  return BLANK_LABEL;
}

/** Wire_Amount: a whole-naira amount as written on the wire, `NGN 5,000`. */
export function wireAmount(naira: number): string {
  const whole = Number.isFinite(naira) ? Math.trunc(Math.abs(naira)) : 0;
  const digits = BigInt(whole).toString();
  let grouped = "";
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) {
      grouped += ",";
    }
    grouped += digits.charAt(i);
  }
  return `NGN ${grouped}`;
}

/**
 * Offered_Options of a screen text: the leading number (as written) of each
 * line that starts, after optional spaces, with one or two ASCII digits and
 * then `.`, `)` or `:`. In line order, duplicates kept.
 */
export function offeredOptions(text: string): readonly string[] {
  const options: string[] = [];
  for (const line of text.split(/\r?\n/)) {
    const match = OPTION_LINE.exec(line);
    const option = match?.[1];
    if (option !== undefined) {
      options.push(option);
    }
  }
  return options;
}

/** Selection_Screen: at least one Offered_Option other than `0` and `00`. */
export function isSelectionScreen(text: string): boolean {
  return offeredOptions(text).some((option) => option !== "0" && option !== "00");
}

/**
 * Accepted_Input for the screen the caller was reading. On a Selection_Screen:
 * an Offered_Option, or an input `classifyInput` calls back or exit. On any
 * other CON screen: a non-empty input of the digits `0` to `9` only.
 */
export function isAcceptedInput(previousScreenText: string, input: string): boolean {
  if (isSelectionScreen(previousScreenText)) {
    return offeredOptions(previousScreenText).includes(input) || classifyInput(input) !== "none";
  }
  return ONLY_DIGITS.test(input);
}

/** True when `t` shows the path's last text again, possibly with one hint line added or removed. */
function reshows(t: string, top: string): boolean {
  return t === top || t.endsWith(`\n${top}`) || top.endsWith(`\n${t}`);
}

/**
 * Path_Depth of each `CON` record of one Session, in step order: a navigation
 * stack of screen texts, so a balance check and the step back from it do not
 * inflate a transfer. The result holds one number per `CON` record, in the
 * order those records appear; `END` and `null` records get no depth and the
 * navigation stack ignores them. The first `CON` record is the Root_Screen
 * (depth 0). For each later `CON` record, with screen text `t` and the input
 * that produced it, the first rule that matches updates the path:
 *
 * 1. `t` is the Root_Screen: the path resets to the Root_Screen alone.
 * 2. `t` re-shows the path's last text (equal, or one line longer or shorter
 *    at the front): the path stays as it is.
 * 3. `t` is already on the path: the path is cut to end at its first occurrence.
 * 4. `classifyInput` calls the input back or exit and the path holds more than
 *    one text: the last text is removed.
 * 5. Otherwise `t` is appended.
 *
 * Never reads `StepRecord.menuDepth`.
 */
export function pathDepths(sessionRecords: readonly StepRecord[]): readonly number[] {
  const depths: number[] = [];
  let path: string[] = [];
  let root: string | undefined;

  for (const record of sessionRecords) {
    if (record.replyKind !== "CON") {
      continue;
    }
    const t = record.screenText;
    const top = path[path.length - 1];
    if (root === undefined || top === undefined) {
      root = t;
      path = [t];
    } else if (t === root) {
      path = [root];
    } else if (reshows(t, top)) {
      // Rule 2: the same screen again; the path is unchanged.
    } else if (path.includes(t)) {
      path = path.slice(0, path.indexOf(t) + 1);
    } else if (classifyInput(record.input) !== "none" && path.length > 1) {
      path = path.slice(0, -1);
    } else {
      path = [...path, t];
    }
    depths.push(path.length - 1);
  }
  return depths;
}
