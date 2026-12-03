// Human timing model: how long a simulated person takes to read a screen and
// type an input. Pure functions of a HumanProfile and text; no clock, no I/O.

import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";

export interface LargeTextMode {
  /** Positive integer. */
  readonly charsPerLine: number;
  /** Positive integer. */
  readonly linesPerPage: number;
  /** Non-negative, finite. */
  readonly scrollSeconds: number;
}

export interface HumanProfile {
  /** Positive, finite. */
  readonly readingWpm: number;
  /** Non-negative, finite. */
  readonly keypressSeconds: number;
  readonly largeTextMode?: LargeTextMode;
}

export type HumanProfileErrorCode = "invalid_human_profile";

const isPositiveFinite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value > 0;

const isNonNegativeFinite = (value: unknown): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= 0;

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0;

const invalid = (field: string, message: string) =>
  err(errorValue("invalid_human_profile", message, { field }));

/**
 * Checks `readingWpm`, `keypressSeconds`, then (only when `largeTextMode` is
 * present) `charsPerLine`, `linesPerPage`, `scrollSeconds`, in that order.
 * Returns the profile unchanged, or the error naming the first bad field.
 */
export function resolveHumanProfile(
  profile: HumanProfile,
): Result<HumanProfile, ErrorValue<HumanProfileErrorCode>> {
  if (!isPositiveFinite(profile.readingWpm)) {
    return invalid("readingWpm", "readingWpm must be a positive finite number.");
  }
  if (!isNonNegativeFinite(profile.keypressSeconds)) {
    return invalid("keypressSeconds", "keypressSeconds must be a non-negative finite number.");
  }
  const mode = profile.largeTextMode;
  if (mode !== undefined) {
    if (!isPositiveInteger(mode.charsPerLine)) {
      return invalid("charsPerLine", "charsPerLine must be a positive integer.");
    }
    if (!isPositiveInteger(mode.linesPerPage)) {
      return invalid("linesPerPage", "linesPerPage must be a positive integer.");
    }
    if (!isNonNegativeFinite(mode.scrollSeconds)) {
      return invalid("scrollSeconds", "scrollSeconds must be a non-negative finite number.");
    }
  }
  return ok(profile);
}

/** Number of maximal runs of non-whitespace characters. */
export function wordCount(text: string): number {
  return text.split(/\s+/).filter(Boolean).length;
}

/** Wrapped line count of one `\n`-free line; at least 1. */
function wrappedLineCount(line: string, width: number): number {
  let lines = 0;
  let current = 0; // length of the line being built; 0 means empty
  for (const word of line.split(" ")) {
    if (word.length === 0) continue;
    if (word.length > width) {
      if (current > 0) {
        lines += 1;
        current = 0;
      }
      lines += Math.floor(word.length / width);
      current = word.length % width;
    } else if (current === 0) {
      current = word.length;
    } else if (current + 1 + word.length <= width) {
      current += 1 + word.length;
    } else {
      lines += 1;
      current = word.length;
    }
  }
  if (current > 0) lines += 1;
  return Math.max(lines, 1);
}

/** Pages needed to show `text` in Large_Text_Mode; at least 1. */
export function pageCount(text: string, mode: LargeTextMode): number {
  let lines = 0;
  for (const line of text.split("\n")) {
    lines += wrappedLineCount(line, mode.charsPerLine);
  }
  return Math.max(Math.ceil(lines / mode.linesPerPage), 1);
}

export function readingTime(previousScreenText: string, profile: HumanProfile): number {
  return Math.round((wordCount(previousScreenText) * 60000) / profile.readingWpm);
}

export function typingTime(input: string, profile: HumanProfile): number {
  return Math.round(profile.keypressSeconds * 1000 * input.length);
}

export function scrollOverhead(previousScreenText: string, profile: HumanProfile): number {
  const mode = profile.largeTextMode;
  if (mode === undefined) return 0;
  return Math.round(mode.scrollSeconds * 1000 * (pageCount(previousScreenText, mode) - 1));
}

export function readTypeTime(
  previousScreenText: string,
  input: string,
  profile: HumanProfile,
): number {
  return (
    readingTime(previousScreenText, profile) +
    typingTime(input, profile) +
    scrollOverhead(previousScreenText, profile)
  );
}
