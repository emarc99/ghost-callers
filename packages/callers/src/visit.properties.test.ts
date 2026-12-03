import { dial, redial, sendInput } from "@ghost-callers/phone";
import type { Gateway, GatewayResponse, SessionState, StepRecord } from "@ghost-callers/phone";
import { err, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result, UssdRequest } from "@ghost-callers/protocol";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Persona } from "./schema.js";
import { personaPhoneConfig } from "./schema.js";
import { arbScript, scriptedAnswerAt } from "./testing/arbitraries.js";
import type { VisitScript } from "./testing/arbitraries.js";
import { testPersona } from "./testing/fixtures.js";
import { createStubLlm } from "./testing/stub-llm.js";
import { runVisit } from "./visit.js";

const SEED = 20260101;
const PHONE_SEED = 7;

/** A gateway that answers the n-th request from the script. Each call to this builds a fresh counter. */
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

function personaFor(script: VisitScript): Persona {
  return {
    ...testPersona,
    body: {
      ...testPersona.body,
      networkOverrides: { latencyMs: 900, dropProbability: script.dropProbability },
    },
    behaviour: script.behaviour,
  };
}

describe("visit trace properties", () => {
  // Feature: caller-engine, Property 7: The trace is the phone's record, in order
  it("Property 7: the trace is the phone's record, in order", async () => {
    await fc.assert(
      fc.asyncProperty(arbScript, async (script) => {
        const persona = personaFor(script);
        const config = personaPhoneConfig(persona, { seed: PHONE_SEED, serviceCode: "*919#" });
        const result = await runVisit(
          persona,
          config,
          scriptedGateway(script),
          createStubLlm(script.llm).client,
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const { steps } = result.value;

        // Replay the same actions against a fresh phone and gateway to get the phone's own records.
        const gateway = scriptedGateway(script);
        const expected: StepRecord[] = [];
        let state: SessionState | undefined;
        for (const step of steps) {
          const outcome =
            step.action.kind === "dial" || state === undefined
              ? await dial(config, gateway)
              : step.action.kind === "redial"
                ? await redial(state, gateway)
                : await sendInput(state, step.action.input, gateway);
          expect(outcome.ok).toBe(true);
          if (!outcome.ok) return;
          state = outcome.value.state;
          expected.push(outcome.value.record);
        }

        steps.forEach((step, i) => {
          expect(step.record.stepIndex).toBe(i);
          expect(step.record).toEqual(expected[i]);
          if (step.action.kind === "input") {
            expect(step.action.input).toBe(step.record.input);
          }
        });
      }),
      { seed: SEED, numRuns: 100 },
    );
  });

  // Feature: caller-engine, Property 8: Budget and redial limits hold
  it("Property 8: budget and redial limits hold", async () => {
    await fc.assert(
      fc.asyncProperty(
        arbScript,
        fc.integer({ min: 1, max: 12 }),
        fc.boolean(),
        async (generated, maxSteps, noRedials) => {
          const script: VisitScript = noRedials
            ? { ...generated, behaviour: { ...generated.behaviour, redialOn: [] } }
            : generated;
          const persona = personaFor(script);
          const config = personaPhoneConfig(persona, { seed: PHONE_SEED, serviceCode: "*919#" });
          const result = await runVisit(
            persona,
            config,
            scriptedGateway(script),
            createStubLlm(script.llm).client,
            { maxSteps },
          );
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          const trace = result.value;

          expect(trace.steps.length).toBeGreaterThanOrEqual(1);
          expect(trace.steps.length).toBeLessThanOrEqual(maxSteps);
          expect(trace.redials).toBeLessThanOrEqual(persona.behaviour.maxRedials);

          const redialSteps = trace.steps.filter((s) => s.action.kind === "redial");
          expect(trace.redials).toBe(redialSteps.length);
          trace.steps.forEach((step, i) => {
            if (step.action.kind !== "redial") return;
            const previous = trace.steps[i - 1];
            expect(previous).toBeDefined();
            if (previous === undefined) return;
            expect(persona.behaviour.redialOn).toContain(previous.record.status);
          });
          if (persona.behaviour.redialOn.length === 0) {
            expect(trace.redials).toBe(0);
          }
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });

  // Feature: caller-engine, Property 10: Goal detection is exact
  it("Property 10: goal detection is exact", async () => {
    await fc.assert(
      fc.asyncProperty(
        arbScript,
        fc.option(fc.nat({ max: 11 }), { nil: undefined }),
        fc.boolean(),
        async (script, pick, upper) => {
          const base = personaFor(script);
          const config = personaPhoneConfig(base, { seed: PHONE_SEED, serviceCode: "*919#" });

          // Optionally derive successText from a screen of a first run, so matches actually occur.
          let successText = base.goal.successText;
          if (pick !== undefined) {
            const first = await runVisit(
              base,
              config,
              scriptedGateway(script),
              createStubLlm(script.llm).client,
            );
            expect(first.ok).toBe(true);
            if (!first.ok) return;
            const screen = first.value.steps[pick % first.value.steps.length]?.record.screenText;
            const words = (screen ?? "").split(/\s+/).filter((w) => w.length > 0);
            if (words.length > 0) {
              const text = words.slice(0, 2).join(" ");
              successText = upper ? text.toUpperCase() : text;
            }
          }

          const persona: Persona = { ...base, goal: { ...base.goal, successText } };
          const result = await runVisit(
            persona,
            config,
            scriptedGateway(script),
            createStubLlm(script.llm).client,
          );
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          const trace = result.value;

          const matches = (r: StepRecord): boolean =>
            (r.status === "open" || r.status === "ended") &&
            r.screenText.toLowerCase().includes(successText.toLowerCase());
          const matchIndex = trace.steps.findIndex((s) => matches(s.record));

          expect(trace.goalReached).toBe(matchIndex !== -1);
          if (trace.goalReached) {
            expect(matchIndex).toBe(trace.steps.length - 1);
          }
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });
});
