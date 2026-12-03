import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { EvidenceItem } from "@ghost-callers/evidence";
import { applyGuard } from "./guard.js";
import { guardInputArb } from "./testing/arbitraries.js";
import type { Complaint } from "./types.js";

// Guard soundness property test (task 3.3) goes below the example tests.

const OVER_LENGTH: EvidenceItem = {
  id: "E3",
  kind: "over_length",
  stepIndex: 1,
  sessionId: "sid-1-0",
  summary: "Screen 'Your balance' is 241 septets, over the 182 limit.",
  length: 241,
  limit: 182,
  encoding: "gsm7",
};

const NO_WAY_BACK: EvidenceItem = {
  id: "E4",
  kind: "no_way_back",
  stepIndex: 2,
  sessionId: "sid-1-0",
  summary: "Screen 'Select bank' offers no way back.",
};

const SLOW_REPLY: EvidenceItem = {
  id: "E5",
  kind: "slow_reply",
  stepIndex: 3,
  sessionId: "sid-1-0",
  summary: "Reply took 11.0 s.",
  serverMs: 11000,
};

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

function complaint(overrides: Partial<Complaint> = {}): Complaint {
  return {
    id: "C1",
    text: "The caller's words.",
    kind: "no_way_back",
    cites: ["E4"],
    ...overrides,
  };
}

const EVIDENCE: readonly EvidenceItem[] = [OVER_LENGTH, NO_WAY_BACK, SLOW_REPLY];

function only(complaints: readonly Complaint[], evidence = EVIDENCE) {
  const verdicts = applyGuard(complaints, evidence);
  expect(verdicts).toHaveLength(1);
  const verdict = verdicts[0];
  if (verdict === undefined) throw new Error("no verdict");
  return verdict;
}

describe("applyGuard rule rows", () => {
  it("row 1: no citation is a whisper", () => {
    const v = only([complaint({ cites: [] })]);
    expect(v).toMatchObject({ verdict: "whisper", rule: 1, reason: "cites no measurement" });
  });

  it("row 2: one unmeasured id (singular)", () => {
    const v = only([complaint({ cites: ["E12"] })]);
    expect(v).toMatchObject({
      verdict: "whisper",
      rule: 2,
      reason: "cites E12, which was never measured",
    });
  });

  it("row 2: several unmeasured ids (plural), each id once in cite order", () => {
    const v = only([complaint({ cites: ["E12", "E13", "E12"] })]);
    expect(v).toMatchObject({
      verdict: "whisper",
      rule: 2,
      reason: "cites E12, E13, which were never measured",
    });
  });

  it("row 3: an unmeasurable kind is a whisper", () => {
    const v = only([complaint({ kind: "confusing wording", cites: ["E4"] })]);
    expect(v).toMatchObject({
      verdict: "whisper",
      rule: 3,
      reason: "'confusing wording' isn't measurable",
    });
  });

  it("row 3: a null kind reads 'unspecified'", () => {
    const v = only([complaint({ kind: null })]);
    expect(v).toMatchObject({
      verdict: "whisper",
      rule: 3,
      reason: "'unspecified' isn't measurable",
    });
  });

  it("row 4: one wrong-kind id (singular)", () => {
    const v = only([complaint({ cites: ["E3"] })]);
    expect(v).toMatchObject({
      verdict: "whisper",
      rule: 4,
      reason: "cites E3 (over_length), which doesn't show no_way_back",
    });
  });

  it("row 4: several wrong-kind ids (plural)", () => {
    const v = only([complaint({ cites: ["E3", "E5"] })]);
    expect(v).toMatchObject({
      verdict: "whisper",
      rule: 4,
      reason: "cites E3 (over_length), E5 (slow_reply), which don't show no_way_back",
    });
  });

  it("row 4 ignores unknown ids cited beside a wrong-kind id", () => {
    const v = only([complaint({ cites: ["E99", "E3"] })]);
    expect(v).toMatchObject({
      verdict: "whisper",
      rule: 4,
      reason: "cites E3 (over_length), which doesn't show no_way_back",
    });
  });

  it("row 5: a matching id is a haunting with that item attached", () => {
    const v = only([complaint()]);
    expect(v).toMatchObject({ verdict: "haunting", rule: 5 });
    if (v.verdict === "haunting") expect(v.evidence).toEqual([NO_WAY_BACK]);
  });

  it("mixed citations: unknown and wrong-kind ids beside a match still haunt, matching item only", () => {
    const v = only([complaint({ cites: ["E12", "E3", "E4"] })]);
    expect(v.verdict).toBe("haunting");
    expect(v.rule).toBe(5);
    if (v.verdict === "haunting") {
      expect(v.evidence).toEqual([NO_WAY_BACK]);
      expect(v.evidence[0]).toBe(NO_WAY_BACK);
    }
  });

  it("returns one verdict per complaint, in order", () => {
    const verdicts = applyGuard(
      [complaint({ id: "A", cites: [] }), complaint({ id: "B" }), complaint({ id: "C", cites: ["E12"] })],
      EVIDENCE,
    );
    expect(verdicts.map((v) => [v.complaint.id, v.verdict])).toEqual([
      ["A", "whisper"],
      ["B", "haunting"],
      ["C", "whisper"],
    ]);
  });
});

describe("applyGuard Claimed_Kind normalization", () => {
  it.each(["No Way Back", "no-way-back", "NO_WAY_BACK", "  no way back! "])(
    "spelling %j matches no_way_back",
    (spelling) => {
      const v = only([complaint({ kind: spelling })]);
      expect(v.verdict).toBe("haunting");
    },
  );

  it("a kind with no letters or digits normalizes to null", () => {
    const v = only([complaint({ kind: "---" })]);
    expect(v).toMatchObject({ rule: 3, reason: "'unspecified' isn't measurable" });
  });
});

describe("applyGuard purity", () => {
  it("leaves inputs unmodified, accepts frozen evidence and repeats deep-equal", () => {
    const evidence = deepFreeze(structuredClone([...EVIDENCE]));
    const complaints = deepFreeze([
      complaint({ id: "A", cites: ["E3", "E4"] }),
      complaint({ id: "B", cites: [] }),
      complaint({ id: "C", kind: null, cites: ["E5"] }),
    ]);
    const evidenceBefore = structuredClone(evidence);
    const complaintsBefore = structuredClone(complaints);

    const first = applyGuard(complaints, evidence);
    const second = applyGuard(complaints, evidence);

    expect(evidence).toEqual(evidenceBefore);
    expect(complaints).toEqual(complaintsBefore);
    expect(second).toEqual(first);
  });

  it("does not read the complaint text", () => {
    const a = only([complaint({ text: "one" })]);
    const b = only([complaint({ text: "something else entirely" })]);
    expect(a.verdict).toBe(b.verdict);
    expect(a.rule).toBe(b.rule);
  });
});

// Independent oracle: Claimed_Kind per the requirements (lowercase, runs of
// non-[a-z0-9] become "_", trim "_", empty becomes null).
function expectedClaimedKind(kind: string | null): string | null {
  if (kind === null) return null;
  const normalized = kind
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized === "" ? null : normalized;
}

describe("applyGuard soundness property", () => {
  // Feature: evidence-and-guard, Property 1: Guard Soundness
  // **Validates: Requirements 10.5, 10.6, 9.1, 9.7, 10.3, 18.5**
  it("a complaint is a haunting iff it cites an existing id whose kind is its Claimed_Kind", () => {
    fc.assert(
      fc.property(guardInputArb, ({ evidence, complaints }) => {
        const verdicts = applyGuard(complaints, evidence);

        expect(verdicts).toHaveLength(complaints.length);
        complaints.forEach((c, i) => {
          const v = verdicts[i];
          if (v === undefined) throw new Error("missing verdict");
          expect(v.complaint).toEqual(c);

          const claimed = expectedClaimedKind(c.kind);
          const expectHaunting =
            claimed !== null &&
            c.cites.some((id) => evidence.some((item) => item.id === id && item.kind === claimed));

          expect(v.verdict).toBe(expectHaunting ? "haunting" : "whisper");
          if (v.verdict === "whisper") {
            expect(v.reason.length).toBeGreaterThan(0);
          } else {
            expect(v.evidence.length).toBeGreaterThan(0);
            for (const item of v.evidence) {
              expect(item.kind).toBe(claimed);
              expect(c.cites).toContain(item.id);
            }
          }
        });
      }),
      { seed: 20260101, numRuns: 300 },
    );
  });
});
