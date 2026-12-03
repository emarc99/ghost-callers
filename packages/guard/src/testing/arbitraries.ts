import fc from "fast-check";
import { EVIDENCE_KINDS } from "@ghost-callers/evidence";
import type { EvidenceItem, EvidenceKind } from "@ghost-callers/evidence";
import type { Complaint } from "../types.js";

/** Build a well-formed item of the given kind; only id and kind matter to the guard. */
export function evidenceItem(id: string, kind: EvidenceKind, n: number): EvidenceItem {
  const base = { id, stepIndex: n, sessionId: "sid-1-0", summary: `measured ${kind}` };
  switch (kind) {
    case "over_length":
      return { ...base, kind, length: 241, limit: 182, encoding: "gsm7" };
    case "no_way_back":
      return { ...base, kind };
    case "slow_reply":
      return { ...base, kind, serverMs: 11000 };
    case "session_timeout":
      return { ...base, kind, elapsedSessionMs: 180000 };
    case "deep_menu":
      return { ...base, kind, depth: 6, tolerance: 4 };
    case "input_kills_session":
      return { ...base, kind, previousStepIndex: 0 };
    case "unclear_confirmation":
      return { ...base, kind, amountShown: false, recipientShown: true };
    case "pin_exposed":
      return { ...base, kind };
    case "double_charge":
      return { ...base, kind, debits: [] };
    case "goal_not_completed":
      return { ...base, kind, outcome: "gave_up" };
  }
}

const evidenceKindArb: fc.Arbitrary<EvidenceKind> = fc.constantFrom(...EVIDENCE_KINDS);

/** Evidence lists with distinct ids `E<n>` and kinds drawn from EVIDENCE_KINDS (repeats allowed). */
export const evidenceListArb: fc.Arbitrary<readonly EvidenceItem[]> = fc
  .uniqueArray(fc.integer({ min: 1, max: 40 }), { minLength: 0, maxLength: 12 })
  .chain((nums) =>
    fc
      .array(evidenceKindArb, { minLength: nums.length, maxLength: nums.length })
      .map((kinds) =>
        nums.map((n, i) => evidenceItem(`E${n}`, kinds[i] ?? "no_way_back", i)),
      ),
  );

/** Ids that can never be in an evidence list from evidenceListArb (it only uses E1..E40). */
const absentIdArb: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 100, max: 999 }).map((n) => `E${n}`),
  fc.constantFrom("", "e1", "X7", "E0", "E-1", "E01"),
);

const unmeasurableKindArb: fc.Arbitrary<string> = fc.constantFrom(
  "confusing wording",
  "Confusing-Wording",
  "tone",
  "layout taste",
  "over_length_extra",
  "overlength",
  "no way back at all",
  "",
  "---",
  "   ",
);

/** A kind spelling: exact, decorated (case, separators, padding), unmeasurable, or null. */
function kindArb(): fc.Arbitrary<string | null> {
  const decorated = fc
    .tuple(
      evidenceKindArb,
      fc.constantFrom("_", " ", "-", "  ", " - ", "__"),
      fc.constantFrom("lower", "upper", "title"),
      fc.constantFrom("", " ", "!", "--", "  "),
      fc.constantFrom("", " ", "?", "__"),
    )
    .map(([kind, sep, casing, pre, post]) => {
      const words = kind.split("_").map((w) =>
        casing === "upper" ? w.toUpperCase() : casing === "title" ? w.charAt(0).toUpperCase() + w.slice(1) : w,
      );
      return `${pre}${words.join(sep)}${post}`;
    });
  return fc.oneof(
    evidenceKindArb,
    decorated,
    unmeasurableKindArb,
    fc.constant(null),
  );
}

/** Complaints whose cites mix ids that exist in `evidence` (any kind) with absent ids. */
export function complaintsArb(evidence: readonly EvidenceItem[]): fc.Arbitrary<readonly Complaint[]> {
  const presentIds = evidence.map((item) => item.id);
  const idArb: fc.Arbitrary<string> =
    presentIds.length === 0
      ? absentIdArb
      : fc.oneof(fc.constantFrom(...presentIds), fc.constantFrom(...presentIds), absentIdArb);
  const complaintArb = fc.record({
    text: fc.string({ maxLength: 40 }),
    kind: kindArb(),
    cites: fc.array(idArb, { minLength: 0, maxLength: 6 }),
  });
  return fc
    .array(complaintArb, { minLength: 0, maxLength: 10 })
    .map((list) => list.map((c, i) => ({ id: `C${i + 1}`, ...c })));
}

/** One evidence list plus complaints that cite into it. */
export const guardInputArb: fc.Arbitrary<{
  evidence: readonly EvidenceItem[];
  complaints: readonly Complaint[];
}> = evidenceListArb.chain((evidence) =>
  complaintsArb(evidence).map((complaints) => ({ evidence, complaints })),
);
