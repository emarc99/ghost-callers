import { dial } from "@ghost-callers/phone";
import type { PhoneConfig } from "@ghost-callers/phone";
import { err, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result, UssdRequest } from "@ghost-callers/protocol";
import type { Gateway, GatewayResponse } from "@ghost-callers/phone";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { arbScript, scriptedAnswerAt } from "./testing/arbitraries.js";
import type { VisitScript } from "./testing/arbitraries.js";
import { bankLikeScreen, testPersona } from "./testing/fixtures.js";
import { createFnGateway } from "./testing/stub-gateway.js";
import { createStubLlm } from "./testing/stub-llm.js";
import type { StubLlmReply } from "./testing/stub-llm.js";
import { buildDecisionMessages } from "./prompts.js";
import { personaPhoneConfig } from "./schema.js";
import type { Persona } from "./schema.js";
import { runVisit } from "./visit.js";
import type { VisitOptions } from "./visit.js";

const reply = (thought: string, input: string): string => JSON.stringify({ thought, input });

function persona(drop: number, behaviour: Persona["behaviour"] = testPersona.behaviour): Persona {
  return {
    ...testPersona,
    body: {
      ...testPersona.body,
      networkOverrides: { latencyMs: 900, dropProbability: drop },
    },
    behaviour,
  };
}

function setup(
  script: readonly StubLlmReply[],
  opts: { drop?: number; behaviour?: Persona["behaviour"]; options?: Partial<VisitOptions> } = {},
) {
  const p = persona(opts.drop ?? 0, opts.behaviour);
  const config = personaPhoneConfig(p, { seed: 7, serviceCode: "*919#" });
  const gw = createFnGateway(bankLikeScreen);
  const llm = createStubLlm(script);
  const run = async () => {
    const result = await runVisit(p, config, gw.gateway, llm.client, opts.options);
    if (!result.ok) throw new Error(`visit failed: ${result.error.code}`);
    return result.value;
  };
  return { p, config, gw, llm, run };
}

const SEND_SCRIPT = [
  reply("I will send money.", "2"),
  reply("Account number.", "0000000001"),
  reply("The amount.", "5000"),
  reply("My PIN.", "1234"),
];

describe("runVisit", () => {
  it("reaches the goal on an END success screen", async () => {
    const s = setup(SEND_SCRIPT);
    const trace = await s.run();
    expect(trace.outcome).toBe("goal_reached");
    expect(trace.goalReached).toBe(true);
    expect(trace.steps).toHaveLength(5);
    expect(trace.llmCalls).toBe(4);
    const last = trace.steps[4];
    expect(last?.record.status).toBe("ended");
    expect(last?.record.screenText).toContain("Sent NGN 5,000");
    expect(trace.steps.map((st) => st.record.stepIndex)).toEqual([0, 1, 2, 3, 4]);
    trace.steps.forEach((st) => {
      if (st.action.kind === "input") expect(st.action.input).toBe(st.record.input);
    });
  });

  it("hangs up with the final thought and sends no extra request", async () => {
    const s = setup([reply("I give up.", "hang_up")]);
    const trace = await s.run();
    expect(trace.outcome).toBe("hung_up");
    expect(trace.finalThought).toBe("I give up.");
    expect(trace.steps).toHaveLength(1);
    expect(s.gw.requests).toHaveLength(1);
  });

  it("repairs one rejected reply", async () => {
    const s = setup(["", reply("Balance first.", "1"), reply("Done.", "hang_up")]);
    const trace = await s.run();
    expect(trace.decisionFailures).toHaveLength(1);
    expect(trace.steps[1]?.decision?.llmCalls).toBe(2);
    expect(trace.llmCalls).toBe(3);
  });

  it("gives decision_failed when every reply is rejected", async () => {
    const s = setup(["", ""]);
    const trace = await s.run();
    expect(trace.outcome).toBe("decision_failed");
    expect(trace.llmCalls).toBe(2);
    expect(trace.decisionFailures).toHaveLength(2);
  });

  it("keeps the partial trace on an LLM error", async () => {
    const error = { code: "llm_timeout" as const, message: "The model did not answer in time." };
    const s = setup([reply("Balance.", "1"), error]);
    const trace = await s.run();
    expect(trace.outcome).toBe("llm_error");
    expect(trace.steps).toHaveLength(2);
    expect(trace.error).toEqual(error);
  });

  it("redials on a drop without calling the LLM, then ends dropped", async () => {
    const s = setup([], { drop: 1, behaviour: { redialOn: ["dropped"], maxRedials: 2 } });
    const trace = await s.run();
    expect(trace.outcome).toBe("dropped");
    expect(trace.redials).toBe(2);
    expect(trace.steps.map((st) => st.action.kind)).toEqual(["dial", "redial", "redial"]);
    expect(trace.steps[1]?.thought).toBe(testPersona.voice.onRedial);
    expect(trace.steps[2]?.thought).toBe(testPersona.voice.onRedial);
    expect(s.llm.requests).toHaveLength(0);
    expect(trace.llmCalls).toBe(0);
  });

  it("stops at the first drop when redialOn is empty", async () => {
    const s = setup([], { drop: 1, behaviour: { redialOn: [], maxRedials: 2 } });
    const trace = await s.run();
    expect(trace.outcome).toBe("dropped");
    expect(trace.steps).toHaveLength(1);
    expect(trace.redials).toBe(0);
  });

  it("gives budget_exhausted when a wanted redial hits maxSteps", async () => {
    const s = setup([], {
      drop: 1,
      behaviour: { redialOn: ["dropped"], maxRedials: 2 },
      options: { maxSteps: 1 },
    });
    const trace = await s.run();
    expect(trace.outcome).toBe("budget_exhausted");
    expect(trace.steps).toHaveLength(1);
  });

  it("replays at most historyTurns input steps as clean JSON", async () => {
    const s = setup([
      reply("one", "1"),
      reply("back", "0"),
      reply("one again", "1"),
      reply("back again", "0"),
      reply("stop", "hang_up"),
    ], { options: { historyTurns: 2 } });
    await s.run();
    const messages = s.llm.requests[4]?.messages ?? [];
    expect(messages).toHaveLength(6);
    const assistants = messages.filter((m) => m.role === "assistant");
    expect(assistants.map((m) => JSON.parse(m.content))).toEqual([
      { thought: "one again", input: "1" },
      { thought: "back again", input: "0" },
    ]);
  });

  it("lets options.goal override the persona goal", async () => {
    const goal = {
      id: "check-balance",
      instruction: "Check your balance.",
      facts: {},
      successText: "Balance: NGN 12,000",
    };
    const s = setup([reply("Balance.", "1")], { options: { goal } });
    const trace = await s.run();
    expect(trace.outcome).toBe("goal_reached");
    expect(trace.goal).toEqual(goal);
    expect(s.llm.requests[0]?.messages[0]?.content).toContain("Check your balance.");
  });

  it("rejects invalid options before any gateway request", async () => {
    const s = setup([]);
    const result = await runVisit(s.p, s.config, s.gw.gateway, s.llm.client, { maxSteps: 0 });
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("invalid_visit_options");
      expect(result.error.field).toBe("maxSteps");
    }
    expect(s.gw.requests).toHaveLength(0);
  });

  it("returns a dial config error unchanged", async () => {
    const s = setup([]);
    const bad: PhoneConfig = { ...s.config, serviceCode: "not-a-code" };
    const expected = await dial(bad, s.gw.gateway);
    expect(expected.ok).toBe(false);
    const result = await runVisit(s.p, bad, s.gw.gateway, s.llm.client);
    expect(result.ok).toBe(false);
    if (!result.ok && !expected.ok) expect(result.error).toEqual(expected.error);
    expect(s.gw.requests).toHaveLength(0);
  });
});

/** A gateway that answers the n-th request from the script; each call builds a fresh counter. */
function scriptedGateway(script: VisitScript): Gateway {
  let index = 0;
  return {
    send(_request: UssdRequest): Promise<Result<GatewayResponse, ErrorValue>> {
      const answer = scriptedAnswerAt(script, index);
      index += 1;
      return Promise.resolve("code" in answer ? err(answer) : ok(answer));
    },
  };
}

describe("runVisit replay", () => {
  // Feature: caller-engine, Property 9: Visits replay exactly
  it("Property 9: visits replay exactly", async () => {
    await fc.assert(
      fc.asyncProperty(arbScript, async (script) => {
        const p: Persona = {
          ...testPersona,
          body: {
            ...testPersona.body,
            networkOverrides: { latencyMs: 900, dropProbability: script.dropProbability },
          },
          behaviour: script.behaviour,
        };
        const config = personaPhoneConfig(p, { seed: 7, serviceCode: "*919#" });
        const runOnce = () =>
          runVisit(p, config, scriptedGateway(script), createStubLlm(script.llm).client);
        const first = await runOnce();
        const second = await runOnce();
        expect(first.ok).toBe(true);
        expect(second.ok).toBe(true);
        if (!first.ok || !second.ok) return;
        expect(second.value).toEqual(first.value);
        expect(JSON.parse(JSON.stringify(first.value))).toEqual(first.value);
        expect(JSON.parse(JSON.stringify(second.value))).toEqual(second.value);
      }),
      { seed: 20260109, numRuns: 100 },
    );
  });
});

// Local copy of the rule text from the design (Fix Implementation, change 1).
// Task 3.1 replaces it with `import { MISSING_DETAIL_RULE } from "./prompts.js"`.
const EXPECTED_RULE =
  "- If a menu asks you to choose something you were not told, such as a bank, branch or account type, pick the first option that could fit and keep going forward. Don't go back to try the other options one by one. In your thought, say honestly that you don't know it or that the menu doesn't explain it.";

// System-message lines for testPersona and its goal, recorded from the unfixed prompt (first request of the SEND_SCRIPT visit).
const GOLDEN_SYSTEM_LINES: readonly string[] = [
  "You are Test Caller, Test persona for schema and visit tests. You are using a basic feature phone to dial a USSD service.",
  "Goal: Send ₦5,000 to ADA OKAFOR, account 0000000001.",
  "What you know:",
  "recipientAccount: 0000000001",
  "amount: 5000",
  "pin: 1234",
  "How you think: Plain English, brief. Languages: en. Examples of your thoughts:",
  "- I will press 1 for the balance.",
  "Rules:",
  '- Read the screen. Choose the keys you press next. Enter only the digits asked for on this single screen (for example, one menu digit like "2", or the requested number); do not add "#" unless the screen asks for it.',
  "- Write one short first-person thought in your own voice. You are a capable adult; if the menu is confusing, say what confuses you.",
  '- If you want to stop trying, use "hang_up" as the input.',
  "Answer with one JSON object and nothing else:",
  '{"thought": "<one short sentence>", "input": "<keys>"}',
];

const THOUGHT_RULE_START = "- Write one short first-person thought";
const HANG_UP_RULE_START = '- If you want to stop trying, use "hang_up"';

function expectRuleInPlace(messages: readonly { readonly role: string; readonly content: string }[]): void {
  const system = messages[0];
  expect(system?.role).toBe("system");
  const lines = (system?.content ?? "").split("\n");
  expect(lines.filter((line) => line === EXPECTED_RULE)).toHaveLength(1);
  const ruleIdx = lines.indexOf(EXPECTED_RULE);
  const rulesIdx = lines.indexOf("Rules:");
  const thoughtIdx = lines.findIndex((line) => line.startsWith(THOUGHT_RULE_START));
  const answerIdx = lines.findIndex((line) => line.startsWith("Answer with"));
  expect(rulesIdx).toBeGreaterThanOrEqual(0);
  expect(ruleIdx).toBeGreaterThan(rulesIdx);
  expect(ruleIdx).toBeLessThan(answerIdx);
  expect(ruleIdx).toBe(thoughtIdx + 1);
  expect(lines[ruleIdx + 1]?.startsWith(HANG_UP_RULE_START)).toBe(true);
  messages.slice(1).forEach((message) => expect(message.content).not.toContain(EXPECTED_RULE));
}

describe("decision prompt: missing-detail rule", () => {
  it("rule text names bank, branch or account type and no service detail", () => {
    expect(EXPECTED_RULE).toContain("bank, branch or account type");
    expect(EXPECTED_RULE).not.toMatch(/\d/);
    expect(EXPECTED_RULE).not.toContain("*919#");
    expect(EXPECTED_RULE).not.toContain("Haunted");
  });

  it("is in the system message of every request of the SEND_SCRIPT visit", async () => {
    const s = setup(SEND_SCRIPT);
    await s.run();
    expect(s.llm.requests).toHaveLength(4);
    s.llm.requests.forEach((request) => expectRuleInPlace(request.messages));
  });

  it("is in the system message of every request of the repair visit", async () => {
    const s = setup(["", reply("Balance first.", "1"), reply("Done.", "hang_up")]);
    await s.run();
    expect(s.llm.requests).toHaveLength(3);
    s.llm.requests.forEach((request) => expectRuleInPlace(request.messages));
  });

  it("is in the system message with the check-balance goal and empty facts", async () => {
    const goal = {
      id: "check-balance",
      instruction: "Check your balance.",
      facts: {},
      successText: "Balance: NGN 12,000",
    };
    const s = setup([reply("Balance.", "1")], { options: { goal } });
    await s.run();
    expect(s.llm.requests).toHaveLength(1);
    s.llm.requests.forEach((request) => expectRuleInPlace(request.messages));
  });

  it("is in the system message built on redial trace steps, keeping the redial note", async () => {
    const s = setup([], { drop: 1, behaviour: { redialOn: ["dropped"], maxRedials: 2 } });
    const trace = await s.run();
    expect(trace.steps.at(-1)?.action.kind).toBe("redial");
    const messages = buildDecisionMessages({
      persona: s.p,
      goal: trace.goal,
      history: trace.steps,
      historyTurns: 6,
    });
    expectRuleInPlace(messages);
    expect(messages.at(-1)?.content.startsWith("The network dropped. You dialled again.")).toBe(true);
  });

  it("golden: the unfixed system message for testPersona", async () => {
    const s = setup(SEND_SCRIPT);
    await s.run();
    const lines = (s.llm.requests[0]?.messages[0]?.content ?? "").split("\n");
    expect(lines.filter((line) => line !== EXPECTED_RULE)).toEqual(GOLDEN_SYSTEM_LINES);
  });

  it("preservation: the repair message does not carry the rule", async () => {
    const s = setup(["", reply("Balance first.", "1"), reply("Done.", "hang_up")]);
    await s.run();
    const repairRequest = s.llm.requests[1];
    expect(repairRequest).toBeDefined();
    const last = repairRequest?.messages.at(-1);
    expect(last?.role).toBe("user");
    expect(last?.content).not.toContain(EXPECTED_RULE);
  });

  it("preservation: every other system-message line is built from the inputs in order", async () => {
    const s = setup([reply("Balance.", "1")]);
    const trace = await s.run();
    const dialStep = trace.steps.slice(0, 1);
    const text = fc.string({ minLength: 1, maxLength: 30 });
    fc.assert(
      fc.property(
        text,
        fc.array(text, { maxLength: 4 }),
        fc.array(text, { minLength: 1, maxLength: 5 }),
        fc.integer({ min: 0, max: 20 }),
        (instruction, factValues, examples, historyTurns) => {
          const facts = Object.fromEntries(factValues.map((value, i) => [`fact${i}`, value]));
          const goal = { ...trace.goal, instruction, facts };
          const p: Persona = { ...s.p, voice: { ...s.p.voice, examples } };
          const messages = buildDecisionMessages({ persona: p, goal, history: dialStep, historyTurns });
          const actual = (messages[0]?.content ?? "").split("\n").filter((line) => line !== EXPECTED_RULE);
          const expected = [
            `You are ${p.name}, ${p.role}. You are using a basic feature phone to dial a USSD service.`,
            `Goal: ${instruction}`,
            "What you know:",
            ...factValues.map((value, i) => `fact${i}: ${value}`),
            `How you think: ${p.voice.register}. Languages: ${p.voice.languages.join(", ")}. Examples of your thoughts:`,
            ...examples.map((example) => `- ${example}`),
            "Rules:",
            '- Read the screen. Choose the keys you press next. Enter only the digits asked for on this single screen (for example, one menu digit like "2", or the requested number); do not add "#" unless the screen asks for it.',
            "- Write one short first-person thought in your own voice. You are a capable adult; if the menu is confusing, say what confuses you.",
            '- If you want to stop trying, use "hang_up" as the input.',
            "Answer with one JSON object and nothing else:",
            '{"thought": "<one short sentence>", "input": "<keys>"}',
          ];
          expect(actual).toEqual(expected);
        },
      ),
      { seed: 20260601, numRuns: 100 },
    );
  });
});
