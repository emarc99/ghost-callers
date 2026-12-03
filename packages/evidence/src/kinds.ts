/**
 * The ten evidence kinds, in the Evidence_Kind_List order. This is the single
 * ordered list: the collector's sort and the guard's kind mapping both read it.
 */
export const EVIDENCE_KINDS = [
  "over_length",
  "slow_reply",
  "session_timeout",
  "deep_menu",
  "no_way_back",
  "input_kills_session",
  "unclear_confirmation",
  "pin_exposed",
  "double_charge",
  "goal_not_completed",
] as const;

export type EvidenceKind = (typeof EVIDENCE_KINDS)[number];

/** True for exactly the ten kinds in `EVIDENCE_KINDS`, false for every other string. */
export function isEvidenceKind(value: string): value is EvidenceKind {
  return (EVIDENCE_KINDS as readonly string[]).includes(value);
}
