/**
 * fast-check generators for the normalizer tests.
 *
 * Test-only: never exported from `index.ts` and never imported by runtime source.
 */

import fc from "fast-check";
import type { CallerAction, NormalizeLimits } from "../normalize.js";
import type { PersonaBehaviour, RedialTrigger } from "../schema.js";
import { con, end } from "./stub-gateway.js";
import type { FnAnswer } from "./stub-gateway.js";
import type { StubLlmReply } from "./stub-llm.js";

/** Normalizer limits. Thought limit stays above the longest generated thought (under 80 characters). */
export const arbLimits: fc.Arbitrary<NormalizeLimits> = fc.record({
  maxInputLength: fc.integer({ min: 1, max: 30 }),
  maxThoughtLength: fc.integer({ min: 100, max: 300 }),
});

/** A valid keypad input: `^[0-9#]{1,maxInputLength}$`. */
export function arbKeypadInput(maxInputLength: number): fc.Arbitrary<string> {
  return fc.string({
    unit: fc.constantFrom(..."0123456789#".split("")),
    minLength: 1,
    maxLength: Math.max(1, Math.floor(maxInputLength)),
  });
}

const WORDS: readonly string[] = [
  "I",
  "will",
  "press",
  "the",
  "next",
  "key",
  "now",
  "balance",
  "send",
  "money",
  "airtime",
  "menu",
  "screen",
  "wait",
  "ready",
  "₦5,000",
  "account",
  "number",
];

/** A short sentence with no quote characters, backslashes or brackets (may contain `₦`), or null. */
export const arbThought: fc.Arbitrary<string | null> = fc.oneof(
  { weight: 1, arbitrary: fc.constant(null) },
  {
    weight: 4,
    arbitrary: fc
      .array(fc.constantFrom(...WORDS), { minLength: 2, maxLength: 8 })
      .map((words) => `${words.join(" ")}.`),
  },
);

export interface DriftedAction {
  /** The model reply: the clean JSON form with some drift decorations applied. */
  readonly text: string;
  /** What `normalizeAction` must return as the action. */
  readonly expected: CallerAction;
}

const PROSE_BEFORE: readonly string[] = ["Sure, here is my answer:", "Okay.", "My next move:"];
const PROSE_AFTER: readonly string[] = ["Hope that helps.", "Let me know.", "That is my choice."];

/** Plain non-negative integer text that survives a number round trip. */
const isPlainInteger = (input: string): boolean => /^[1-9][0-9]{0,14}$/.test(input);

/**
 * Valid actions (input `^[0-9#]{1,maxInputLength}$`, optional thought) wrapped in any subset of the fixed
 * decorations. The undecorated form is `JSON.stringify({ thought, input })`.
 */
export const arbDriftedAction: fc.Arbitrary<DriftedAction> = arbLimits.chain((limits) =>
  fc
    .record({
      input: arbKeypadInput(limits.maxInputLength),
      thought: arbThought,
      fence: fc.boolean(),
      think: fc.constantFrom("none", "closed", "unclosed"),
      proseBefore: fc.option(fc.constantFrom(...PROSE_BEFORE), { nil: undefined }),
      proseAfter: fc.option(fc.constantFrom(...PROSE_AFTER), { nil: undefined }),
      trailingComma: fc.boolean(),
      singleQuotes: fc.boolean(),
      aliasKeys: fc.boolean(),
      nested: fc.boolean(),
      numeric: fc.boolean(),
    })
    .map((d): DriftedAction => {
      const asNumber = d.numeric && isPlainInteger(d.input);
      const inputKey = d.aliasKeys ? "choice" : "input";
      const thoughtKey = d.aliasKeys ? "reason" : "thought";

      // Key order matches the clean form: thought first, then input.
      const inner: Record<string, unknown> = {
        [thoughtKey]: d.thought,
        [inputKey]: asNumber ? Number(d.input) : d.input,
      };
      let text = JSON.stringify(d.nested ? { action: inner } : inner);

      if (d.trailingComma) text = `${text.slice(0, -1)},}`;
      // Single quotes only when the thought has no quote characters (none are ever generated).
      if (d.singleQuotes && d.thought !== null && !/["']/.test(d.thought)) text = text.replace(/"/g, "'");
      else if (d.singleQuotes && d.thought === null) text = text.replace(/"/g, "'");

      if (d.fence) text = `\`\`\`json\n${text}\n\`\`\``;
      if (d.proseBefore !== undefined) text = `${d.proseBefore}\n${text}`;
      if (d.proseAfter !== undefined) text = `${text}\n${d.proseAfter}`;
      if (d.think === "closed") text = `<think>Let me think about {this} first.</think>\n${text}`;
      else if (d.think === "unclosed") text = `${text}\n<think>and then I wonder`;

      return {
        text,
        expected: { kind: "input", input: d.input, thought: d.thought },
      };
    }),
);

// ---------------------------------------------------------------------------
// Visit scripts
// ---------------------------------------------------------------------------

/** One scripted gateway answer, as plain data so a failing case prints readably. */
export type ScriptedGatewayAnswer =
  | { readonly kind: "con"; readonly body: string }
  | { readonly kind: "end"; readonly body: string }
  | { readonly kind: "error" }
  | { readonly kind: "success" };

/** Everything a visit test needs to build a scripted gateway, a stub LLM and a persona. */
export interface VisitScript {
  /** Answers in request order. The last one repeats once the list runs out (see `scriptedAnswerAt`). */
  readonly gateway: readonly ScriptedGatewayAnswer[];
  /** Stub LLM replies in call order. */
  readonly llm: readonly StubLlmReply[];
  readonly behaviour: PersonaBehaviour;
  /** 0: the network never drops. 1: every request drops. */
  readonly dropProbability: 0 | 1;
}

/** Turns scripted data into the gateway answer for the n-th request (0-based). */
export function scriptedAnswerAt(script: VisitScript, index: number): FnAnswer {
  const answer = script.gateway[Math.min(index, script.gateway.length - 1)];
  if (answer === undefined || answer.kind === "error") {
    return { code: "gateway_unavailable", message: "The scripted gateway failed." };
  }
  if (answer.kind === "success") return end("Sent NGN 5,000 to ADA OKAFOR. Thank you.");
  return answer.kind === "con" ? con(answer.body) : end(answer.body);
}

const arbScreenBody: fc.Arbitrary<string> = fc.constantFrom(
  "Welcome\n1. Check balance\n2. Send money",
  "Enter account number",
  "Enter amount",
  "Enter PIN",
  "Balance: NGN 12,000\n0. Back",
  "Invalid choice",
);

const arbGatewayAnswer: fc.Arbitrary<ScriptedGatewayAnswer> = fc.oneof(
  { weight: 5, arbitrary: arbScreenBody.map((body): ScriptedGatewayAnswer => ({ kind: "con", body })) },
  { weight: 2, arbitrary: arbScreenBody.map((body): ScriptedGatewayAnswer => ({ kind: "end", body })) },
  { weight: 1, arbitrary: fc.constant<ScriptedGatewayAnswer>({ kind: "error" }) },
  { weight: 1, arbitrary: fc.constant<ScriptedGatewayAnswer>({ kind: "success" }) },
);

const arbLlmReply: fc.Arbitrary<StubLlmReply> = fc.oneof(
  // Clean
  { weight: 4, arbitrary: arbKeypadInput(4).map((input) => JSON.stringify({ thought: "I will press it.", input })) },
  // Drifted
  { weight: 3, arbitrary: arbDriftedAction.map((d) => d.text) },
  // Invalid
  { weight: 2, arbitrary: fc.constantFrom("", "I am not sure what to do.", '{"thought": "hmm", "input": "abc"}') },
  // Hang up
  { weight: 1, arbitrary: fc.constant(JSON.stringify({ thought: "I give up.", input: "hang_up" })) },
  // LLM error
  {
    weight: 1,
    arbitrary: fc.constantFrom<StubLlmReply>(
      { code: "llm_unreachable", message: "The LLM could not be reached." },
      { code: "llm_timeout", message: "The LLM did not answer in time." },
    ),
  },
);

const arbBehaviour: fc.Arbitrary<PersonaBehaviour> = fc.record({
  redialOn: fc.subarray<RedialTrigger>(["dropped", "expired", "failed"]),
  maxRedials: fc.integer({ min: 0, max: 5 }),
});

/** Scripted gateway answers, stub LLM replies, a persona behaviour and a drop probability of 0 or 1. */
export const arbScript: fc.Arbitrary<VisitScript> = fc.record({
  gateway: fc.array(arbGatewayAnswer, { minLength: 1, maxLength: 12 }),
  llm: fc.array(arbLlmReply, { minLength: 0, maxLength: 30 }),
  behaviour: arbBehaviour,
  dropProbability: fc.constantFrom<0 | 1>(0, 1),
});
