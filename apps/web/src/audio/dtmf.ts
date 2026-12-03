/**
 * DTMF tone pairs from the ITU-T Q.23 table. Each key sounds one row tone and
 * one column tone at the same time.
 */

export type DtmfKey = "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "*" | "0" | "#";

/** Row (low group) frequencies in Hz, top keypad row first. */
export const DTMF_ROWS = [697, 770, 852, 941] as const;

/** Column (high group) frequencies in Hz, left keypad column first. */
export const DTMF_COLS = [1209, 1336, 1477] as const;

const [ROW_1, ROW_2, ROW_3, ROW_4] = DTMF_ROWS;
const [COL_1, COL_2, COL_3] = DTMF_COLS;

export const DTMF_FREQUENCIES: Readonly<Record<DtmfKey, readonly [low: number, high: number]>> = Object.freeze({
  "1": [ROW_1, COL_1],
  "2": [ROW_1, COL_2],
  "3": [ROW_1, COL_3],
  "4": [ROW_2, COL_1],
  "5": [ROW_2, COL_2],
  "6": [ROW_2, COL_3],
  "7": [ROW_3, COL_1],
  "8": [ROW_3, COL_2],
  "9": [ROW_3, COL_3],
  "*": [ROW_4, COL_1],
  "0": [ROW_4, COL_2],
  "#": [ROW_4, COL_3],
});

export function isDtmfKey(value: string): value is DtmfKey {
  return Object.hasOwn(DTMF_FREQUENCIES, value);
}
