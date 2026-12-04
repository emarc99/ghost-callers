import { describe, expect, it } from "vitest";
import { buildDecisionMessages, buildReportMessages } from "./prompts.js";
import type { EvidenceItemLike } from "./report.js";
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

const COPY_KIND_RULE =
  '- Copy the exact snake_case kind (the word right after the id) from the measurement line whose id you cite into "kind". Put only the id in "cites". Never put an id in "kind".';
const NO_EVIDENCE_RULE =
  "- No measurements were recorded, so there are no ids to cite. Never invent a measurement id.";
const EMPTY_FORMAT = '{"summary": "<one sentence>", "complaints": []}';

// The first item deliberately differs from the old hard-coded "E1" / over_length example.
const evidence: readonly EvidenceItemLike[] = [
  { id: "E7", kind: "goal_not_completed", summary: "the goal was not reached in 12 steps" },
  { id: "E8", kind: "over_length", summary: "balance screen 241 chars, limit 182" },
];

function reportSystemLines(items: readonly EvidenceItemLike[]): string[] {
  const messages = buildReportMessages({ persona: testPersona, trace, evidence: items, maxTraceSteps: 10 });
  return (messages[0]?.content ?? "").split("\n");
}

function formatExample(lines: readonly string[]): string {
  const example = lines.find((line) => line.startsWith('{"summary"'));
  expect(example).toBeDefined();
  return example ?? "";
}

interface ParsedFormat {
  summary: string;
  complaints: { kind: string; text: string; cites: string[] }[];
}

describe("buildReportMessages with evidence", () => {
  it("builds the format example from the first evidence item", () => {
    const example = formatExample(reportSystemLines(evidence));
    expect(example).toBe(
      '{"summary": "<one sentence>", "complaints": [{"kind": "goal_not_completed", "text": "<one sentence>", "cites": ["E7"]}]}',
    );
    const parsed = JSON.parse(example) as ParsedFormat;
    expect(parsed.complaints).toHaveLength(1);
    expect(parsed.complaints[0]?.kind).toBe("goal_not_completed");
    expect(parsed.complaints[0]?.cites).toEqual(["E7"]);
  });

  it("does not put a later item's kind or the old hard-coded E1 in the example", () => {
    const example = formatExample(reportSystemLines(evidence));
    expect(example).not.toContain("over_length");
    expect(example).not.toContain("E1");
    expect(example).not.toContain("E8");
  });

  it("follows the first item when there is only one", () => {
    const only: readonly EvidenceItemLike[] = [{ id: "E3", kind: "no_way_back", summary: "no back option" }];
    const parsed = JSON.parse(formatExample(reportSystemLines(only))) as ParsedFormat;
    expect(parsed.complaints[0]?.kind).toBe("no_way_back");
    expect(parsed.complaints[0]?.cites).toEqual(["E3"]);
  });

  it("tells the model to copy the exact kind from the cited line and never put an id in kind", () => {
    const lines = reportSystemLines(evidence);
    expect(lines).toContain(COPY_KIND_RULE);
    expect(lines).toContain("- Only cite ids from the list above.");
    expect(lines).not.toContain(NO_EVIDENCE_RULE);
  });

  it("no longer lists example kinds that a small model can copy", () => {
    const text = reportSystemLines(evidence).join("\n");
    expect(text).not.toContain("e.g. over_length");
    expect(text).not.toContain("pin_exposed");
  });

  it("lists every measurement line as id, kind and summary", () => {
    const lines = reportSystemLines(evidence);
    expect(lines).toContain("E7 goal_not_completed: the goal was not reached in 12 steps");
    expect(lines).toContain("E8 over_length: balance screen 241 chars, limit 182");
    expect(lines).not.toContain("(none)");
  });
});

describe("buildReportMessages without evidence", () => {
  it("shows an empty complaints list in the format example", () => {
    const example = formatExample(reportSystemLines([]));
    expect(example).toBe(EMPTY_FORMAT);
    const parsed = JSON.parse(example) as ParsedFormat;
    expect(parsed.complaints).toEqual([]);
  });

  it("reminds the model not to invent measurement ids", () => {
    const lines = reportSystemLines([]);
    expect(lines).toContain(NO_EVIDENCE_RULE);
    expect(lines).not.toContain(COPY_KIND_RULE);
    expect(lines).not.toContain("- Only cite ids from the list above.");
  });

  it("has no example id or kind anywhere in the prompt", () => {
    const text = reportSystemLines([]).join("\n");
    expect(text).not.toContain("E1");
    expect(text).not.toContain("over_length");
    expect(text).toContain("(none)");
  });
});

describe("buildDecisionMessages rules", () => {
  const SINGLE_SCREEN_RULE =
    '- Read the screen. Choose the keys you press next. Enter only the digits asked for on this single screen (for example, one menu digit like "2", or the requested number); do not add "#" unless the screen asks for it.';
  // Rule 3 (caller-branch-loop). It must stay exactly as it is.
  const MISSING_DETAIL_RULE =
    "- If a menu asks you to choose something you were not told, such as a bank, branch or account type, pick the first option that could fit and keep going forward. Don't go back to try the other options one by one. In your thought, say honestly that you don't know it or that the menu doesn't explain it.";

  const rules = (): string[] => {
    const messages = buildDecisionMessages({ persona: testPersona, goal: testPersona.goal, history: [], historyTurns: 6 });
    const lines = (messages[0]?.content ?? "").split("\n");
    const start = lines.indexOf("Rules:");
    const end = lines.findIndex((line) => line.startsWith("Answer with"));
    return lines.slice(start + 1, end);
  };

  it("asks for only this screen's digits and no trailing # as rule 1", () => {
    expect(rules()[0]).toBe(SINGLE_SCREEN_RULE);
    expect(rules().join("\n")).not.toContain("Press only digits or #.");
  });

  it("keeps the missing-detail rule as rule 3, unchanged", () => {
    expect(rules()[2]).toBe(MISSING_DETAIL_RULE);
    expect(rules()).toHaveLength(4);
  });
});

describe("buildReportMessages user turn", () => {
  it.each([
    ["with evidence", evidence],
    ["without evidence", []],
  ] as const)("keeps the user turn that the stub clients key on, %s", (_label, items) => {
    const messages = buildReportMessages({ persona: testPersona, trace, evidence: items, maxTraceSteps: 10 });
    expect(messages.at(-1)).toEqual({ role: "user", content: "Write your report now." });
  });
});
