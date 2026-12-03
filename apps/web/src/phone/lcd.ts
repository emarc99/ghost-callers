// LCD geometry and line wrapping. Pure functions: no DOM, clock or randomness.
// `wrapLines` follows the same rule as `pageCount` in @ghost-callers/phone, so
// the LCD pages exactly as many times as the simulator charged the caller for.

import type { HumanProfile } from "@ghost-callers/phone";
import type { UiConfig } from "../config.js";

export interface LcdLayout {
  readonly charsPerLine: number;
  readonly linesPerPage: number;
  readonly largeText: boolean;
}

/** `largeTextMode` when the persona has one, else the UI_Config defaults. No per-persona branch. */
export function lcdLayout(human: HumanProfile | undefined, defaults: UiConfig["lcd"]): LcdLayout {
  const large = human?.largeTextMode;
  return large !== undefined
    ? { charsPerLine: large.charsPerLine, linesPerPage: large.linesPerPage, largeText: true }
    : {
        charsPerLine: defaults.charsPerLine,
        linesPerPage: defaults.linesPerPage,
        largeText: false,
      };
}

/**
 * Splits on line breaks, then on spaces; skips empty words; cuts a word longer
 * than the line into full-width pieces plus a remainder. Every source line
 * gives at least one LCD line.
 */
export function wrapLines(text: string, width: number): readonly string[] {
  const out: string[] = [];
  for (const source of text.split("\n")) {
    const lines: string[] = [];
    let current = "";
    for (const word of source.split(" ")) {
      if (word.length === 0) continue;
      if (word.length > width) {
        if (current !== "") {
          lines.push(current);
          current = "";
        }
        let i = 0;
        for (; i + width <= word.length; i += width) lines.push(word.slice(i, i + width));
        current = word.slice(i);
      } else if (current === "") {
        current = word;
      } else if (current.length + 1 + word.length <= width) {
        current += ` ${word}`;
      } else {
        lines.push(current);
        current = word;
      }
    }
    if (current !== "") lines.push(current);
    if (lines.length === 0) out.push("");
    else out.push(...lines);
  }
  return out;
}

/** The lines of one page (zero-based); `page` is truncated to an integer and clamped to the valid range. */
export function pageLines(
  lines: readonly string[],
  linesPerPage: number,
  page: number,
): readonly string[] {
  const pages = Math.max(Math.ceil(lines.length / linesPerPage), 1);
  const requested = Number.isFinite(page) ? Math.trunc(page) : 0;
  const p = Math.min(Math.max(requested, 0), pages - 1);
  return lines.slice(p * linesPerPage, (p + 1) * linesPerPage);
}
