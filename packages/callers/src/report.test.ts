import type { StepRecord } from "@ghost-callers/phone";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { draftReport } from "./report.js";
import type { EvidenceItemLike } from "./report.js";
import { testPersona } from "./testing/fixtures.js";
import { createStubLlm } from "./testing/stub-llm.js";
import type { VisitTrace } from "./visit.js";

function record(stepIndex: number, input: string, screenText: string): StepRecord {
  // Only the fields the report prompt reads are filled in; the rest is not used by draftReport.
  return { stepIndex, sessionId: "s1", input, screenText, status: "open" } as unknown as StepRecord;
}

const trace: VisitTrace = {
  personaId: testPersona.id,
  goal: testPersona.goal,
  seed: 1,
  serviceCode: "*919#",
  phoneNumber: testPersona.phoneNumber,
  steps: [
    { action: { kind: "dial" }, thought: null, decision: null, record: record(0, "", "Welcome\n1. Check balance") },
    {
      action: { kind: "input", input: "1" },
      thought: "I will check my balance.",
      decision: { llmCalls: 1, repairs: [] },
      record: record(1, "1", "Balance NGN 12,000"),
    },
  ],
  outcome: "budget_exhausted",
  goalReached: false,
  redials: 0,
  llmCalls: 1,
  finalThought: null,
  decisionFailures: [],
};

const evidence: EvidenceItemLike[] = [
  { id: "E1", kind: "over_length", summary: "balance screen 241 chars, limit 182" },
  { id: "E2", kind: "no_way_back", summary: "no 0 or 00 option on the amount screen" },
];

const reply = (cites: string[]): string =>
  JSON.stringify({
    summary: "It was hard.",
    complaints: [{ kind: "over_length", text: "The screen was too long.", cites }],
  });

describe("draftReport", () => {
  it("makes exactly one LLM call that lists every evidence item", async () => {
    const llm = createStubLlm([reply(["E1"])]);
    const result = await draftReport(testPersona, trace, evidence, llm.client);
    expect(result.ok).toBe(true);
    expect(llm.requests).toHaveLength(1);
    const text = (llm.requests[0]?.messages ?? []).map((m) => m.content).join("\n");
    for (const item of evidence) {
      expect(text).toContain(`${item.id} ${item.kind}: ${item.summary}`);
    }
    expect(text).toContain(testPersona.goal.instruction);
    expect(text).not.toContain("Screen:\n");
  });

  it("keeps a citation that is not in the evidence list", async () => {
    const llm = createStubLlm([reply(["E99"])]);
    const result = await draftReport(testPersona, trace, evidence, llm.client);
    if (!result.ok) throw new Error("expected ok");
    expect(result.value.complaints[0]?.cites).toEqual(["E99"]);
  });

  it("keeps empty cites even when evidence exists", async () => {
    const llm = createStubLlm([reply([])]);
    const result = await draftReport(testPersona, trace, evidence, llm.client);
    if (!result.ok) throw new Error("expected ok");
    expect(result.value.complaints[0]?.cites).toEqual([]);
  });

  it("returns an LLM error unchanged", async () => {
    const error = { code: "llm_timeout" as const, message: "The LLM did not answer in time." };
    const llm = createStubLlm([error]);
    const result = await draftReport(testPersona, trace, evidence, llm.client);
    expect(result).toEqual({ ok: false, error });
  });

  it("rejects an invalid option without calling the LLM", async () => {
    const llm = createStubLlm([reply(["E1"])]);
    const result = await draftReport(testPersona, trace, evidence, llm.client, { maxComplaints: 0 });
    if (result.ok) throw new Error("expected error");
    expect(result.error.code).toBe("invalid_report_options");
    expect(result.error.field).toBe("maxComplaints");
    expect(llm.requests).toHaveLength(0);
  });

  it("cuts raw at maxRawChars", async () => {
    const long = reply(["E1"]) + " ".repeat(500) + "x".repeat(500);
    const llm = createStubLlm([long]);
    const result = await draftReport(testPersona, trace, evidence, llm.client, { maxRawChars: 200 });
    if (!result.ok) throw new Error("expected ok");
    expect([...result.value.raw]).toHaveLength(200);
    expect(long.startsWith(result.value.raw)).toBe(true);
  });

  it("returns exactly the designed fields", async () => {
    const llm = createStubLlm([reply(["E1"])]);
    const result = await draftReport(testPersona, trace, evidence, llm.client);
    if (!result.ok) throw new Error("expected ok");
    expect(Object.keys(result.value).sort()).toEqual(
      ["complaints", "personaId", "raw", "repairs", "summary"].sort(),
    );
    expect(result.value.personaId).toBe(testPersona.id);
    expect(result.value.summary).toBe("It was hard.");
    const complaint = result.value.complaints[0];
    expect(Object.keys(complaint ?? {}).sort()).toEqual(["cites", "id", "kind", "text"].sort());
  });
});

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

describe("draftReport evidence independence", () => {
  // Feature: caller-engine, Property 6: Report citations are copied, never invented or filtered
  // **Validates: Requirements 19.8, 19.9, 19.10**
  it("returns the same complaints whatever evidence list is passed, and leaves the list unmodified", async () => {
    const fixedReply = reply(["E1", "E99"]);
    const baseline = await draftReport(testPersona, trace, [], createStubLlm([fixedReply]).client);
    if (!baseline.ok) throw new Error("expected ok");

    const arbEvidence = fc.array(
      fc.record({
        id: fc.integer({ min: 1, max: 200 }).map((n) => `E${n}`),
        kind: fc.constantFrom("over_length", "no_way_back", "slow_reply", "deep_menu", "pin_exposed"),
        summary: fc.string({ maxLength: 80 }),
      }),
      { maxLength: 12 },
    );

    await fc.assert(
      fc.asyncProperty(arbEvidence, async (list) => {
        const before = structuredClone(list);
        const frozen = deepFreeze(list);
        const llm = createStubLlm([fixedReply]);
        const result = await draftReport(testPersona, trace, frozen, llm.client);
        if (!result.ok) return false;
        expect(result.value.complaints).toEqual(baseline.value.complaints);
        expect(frozen).toEqual(before);
        return true;
      }),
      { seed: 20260601, numRuns: 100 },
    );
  });
});
