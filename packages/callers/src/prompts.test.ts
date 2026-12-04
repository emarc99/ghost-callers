import { describe, expect, it } from "vitest";
import { buildReportMessages } from "./prompts.js";
import { testPersona } from "./testing/fixtures.js";
import type { VisitTrace } from "./visit.js";

const trace: VisitTrace = {
  personaId: testPersona.id,
  goal: testPersona.goal,
  seed: 1,
  serviceCode: "*919#",
  phoneNumber: testPersona.phoneNumber,
  steps: [],
  outcome: "budget_exhausted",
  goalReached: false,
  redials: 0,
  llmCalls: 0,
  finalThought: null,
  decisionFailures: [],
};

const KIND_VS_ID_RULE =
  '- Put the snake_case measurement kind (e.g. over_length, unclear_confirmation, pin_exposed) in "kind", and the id (e.g. "E1") in "cites"\u2014never put an id in "kind".';

function reportSystemLines(): string[] {
  const messages = buildReportMessages({
    persona: testPersona,
    trace,
    evidence: [{ id: "E1", kind: "over_length", summary: "balance screen 241 chars, limit 182" }],
    maxTraceSteps: 10,
  });
  return (messages[0]?.content ?? "").split("\n");
}

describe("buildReportMessages", () => {
  it("tells the model to put the kind in kind and the id in cites", () => {
    expect(reportSystemLines()).toContain(KIND_VS_ID_RULE);
  });

  it("shows a concrete JSON example: a snake_case kind, and an id only in cites", () => {
    const example = reportSystemLines().find((line) => line.startsWith('{"summary"'));
    expect(example).toBeDefined();
    const parsed = JSON.parse(example ?? "") as {
      complaints: { kind: string; cites: string[] }[];
    };
    const complaint = parsed.complaints[0];
    expect(complaint?.kind).toBe("over_length");
    expect(complaint?.cites).toEqual(["E1"]);
    expect(example).not.toContain("<kind>");
  });

  it("keeps the user turn that the stub clients key on", () => {
    const messages = buildReportMessages({ persona: testPersona, trace, evidence: [], maxTraceSteps: 10 });
    expect(messages.at(-1)).toEqual({ role: "user", content: "Write your report now." });
  });
});
