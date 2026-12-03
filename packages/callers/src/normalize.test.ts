import { isGsm7Text, serializeText } from "@ghost-callers/protocol";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { normalizeAction } from "./normalize.js";
import { arbDriftedAction, arbLimits } from "./testing/arbitraries.js";
import type { CallerAction, NormalizeErrorCode, NormalizeLimits } from "./normalize.js";
import type { Repair } from "./json-extract.js";

const limits: NormalizeLimits = { maxInputLength: 20, maxThoughtLength: 200 };

interface OkCase {
  readonly name: string;
  readonly raw: string;
  readonly action: CallerAction;
  readonly repairs: readonly Repair[];
}

const T = "Na balance I go check.";
const input = (value: string, thought: string | null): CallerAction => ({ kind: "input", input: value, thought });

const okCases: readonly OkCase[] = [
  { name: "clean JSON", raw: `{"thought": "${T}", "input": "1"}`, action: input("1", T), repairs: [] },
  {
    name: "code fence",
    raw: '```json\n{"thought": "' + T + '", "input": "1"}\n```',
    action: input("1", T),
    repairs: ["stripped_fence"],
  },
  {
    name: "closed think block",
    raw: `<think>hmm let me see</think>{"thought": "${T}", "input": "2"}`,
    action: input("2", T),
    repairs: ["stripped_think"],
  },
  {
    name: "unclosed think block",
    raw: `{"thought": "${T}", "input": "2"}<think>and then I wonder`,
    action: input("2", T),
    repairs: ["stripped_think"],
  },
  {
    name: "prose around JSON",
    raw: `Sure! Here you go: {"thought": "${T}", "input": "3"} Hope that helps.`,
    action: input("3", T),
    repairs: ["extracted_from_prose"],
  },
  {
    name: "trailing comma",
    raw: `{"thought": "${T}", "input": "1",}`,
    action: input("1", T),
    repairs: ["trailing_comma"],
  },
  {
    name: "single quotes",
    raw: `{'thought': 'Check it.', 'input': '1'}`,
    action: input("1", "Check it."),
    repairs: ["single_quotes"],
  },
  {
    name: "unquoted keys",
    raw: `{thought: "Check it.", input: "1"}`,
    action: input("1", "Check it."),
    repairs: ["unquoted_keys"],
  },
  {
    name: "python literal alongside other fields",
    raw: `{"thought": "Check it.", "input": "1", "done": False}`,
    action: input("1", "Check it."),
    repairs: ["python_literals"],
  },
  {
    name: "alias keys",
    raw: `{"reasoning": "Check it.", "key": "1"}`,
    action: input("1", "Check it."),
    repairs: ["alias_key", "alias_key"],
  },
  {
    name: "nested action object",
    raw: `{"action": {"thought": "Check it.", "input": "1"}}`,
    action: input("1", "Check it."),
    repairs: ["nested_object"],
  },
  {
    name: "numeric input",
    raw: `{"thought": "Check it.", "input": 2}`,
    action: input("2", "Check it."),
    repairs: ["numeric_input"],
  },
  {
    name: "array input",
    raw: `{"thought": "Check it.", "input": ["2", "3"]}`,
    action: input("2", "Check it."),
    repairs: ["array_input"],
  },
  {
    name: "NGN amount with comma",
    raw: `{"thought": "Amount.", "input": "NGN 5,000"}`,
    action: input("5000", "Amount."),
    repairs: ["cleaned_input"],
  },
  {
    name: "naira sign amount",
    raw: `{"thought": "Amount.", "input": "₦5,000"}`,
    action: input("5000", "Amount."),
    repairs: ["cleaned_input"],
  },
  {
    name: "thought keeps the naira sign",
    raw: `{"thought": "I send ₦5,000 now.", "input": "5000"}`,
    action: input("5000", "I send ₦5,000 now."),
    repairs: [],
  },
  {
    name: "unquoted leading-zero number keeps its zeros",
    raw: `{'key': 0000000001}`,
    action: input("0000000001", null),
    repairs: ["regex_fallback", "missing_thought"],
  },
  {
    name: "I will press phrase",
    raw: "I will press 2",
    action: input("2", null),
    repairs: ["regex_fallback", "missing_thought"],
  },
  { name: "bare token", raw: "2", action: input("2", null), repairs: ["bare_input", "missing_thought"] },
  {
    name: "hang up words in JSON",
    raw: `{"thought": "Enough.", "input": "hang up"}`,
    action: { kind: "hang_up", thought: "Enough." },
    repairs: [],
  },
  {
    name: "bare hang up",
    raw: "hang up",
    action: { kind: "hang_up", thought: null },
    repairs: ["bare_input", "missing_thought"],
  },
  {
    name: "missing thought",
    raw: `{"input": "1"}`,
    action: input("1", null),
    repairs: ["missing_thought"],
  },
  {
    name: "blank thought",
    raw: `{"thought": "   ", "input": "1"}`,
    action: input("1", null),
    repairs: ["missing_thought"],
  },
  {
    name: "whitespace in thought collapses",
    raw: `{"thought": "a   b\\n c", "input": "1"}`,
    action: input("1", "a b c"),
    repairs: [],
  },
];

describe("normalizeAction fixture table", () => {
  it.each(okCases)("$name", ({ raw, action, repairs }) => {
    const result = normalizeAction(raw, limits);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.action).toEqual(action);
    expect(result.value.repairs).toEqual(repairs);
  });

  it("cuts a long thought to maxThoughtLength code points", () => {
    const result = normalizeAction(`{"thought": "${"₦".repeat(30)}", "input": "1"}`, {
      ...limits,
      maxThoughtLength: 10,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.action).toEqual(input("1", "₦".repeat(10)));
    expect(result.value.repairs).toEqual(["truncated_thought"]);
  });

  const errCases: ReadonlyArray<{ name: string; raw: string; code: NormalizeErrorCode }> = [
    { name: "star in input", raw: `{"thought": "x", "input": "*"}`, code: "input_contains_delimiter" },
    { name: "star inside digits", raw: `{"thought": "x", "input": "1*2"}`, code: "input_contains_delimiter" },
    { name: "letters", raw: `{"thought": "x", "input": "abc"}`, code: "input_not_keypad" },
    { name: "25 digits", raw: `{"thought": "x", "input": "${"1".repeat(25)}"}`, code: "input_too_long" },
    { name: "empty", raw: "", code: "empty_response" },
    { name: "whitespace only", raw: "  \n\t ", code: "empty_response" },
    { name: "only a think block", raw: "<think>nothing</think>", code: "empty_response" },
    { name: "prose with no keys", raw: "I am not sure what to do here.", code: "no_action" },
  ];

  it.each(errCases)("rejects $name with $code", ({ raw, code }) => {
    const result = normalizeAction(raw, limits);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.error.code).toBe(code);
  });
});

describe("normalizeAction totality", () => {
  // Feature: caller-engine, Property 3: normalizeAction is total
  // **Validates: Requirements 12.3, 12.4**
  it("returns a Result without throwing, and the same Result on a second call", () => {
    const explicit = fc.constantFrom("", "   ", "\n\t \r\n", "\uD800", "\uDC00", "a\uD800b", `{"input": "\uD800"}`);
    fc.assert(
      fc.property(
        fc.oneof(fc.string({ unit: "binary", maxLength: 10_000 }), explicit),
        arbLimits,
        (raw, lims) => {
          const first = normalizeAction(raw, lims);
          const second = normalizeAction(raw, lims);
          expect(typeof first.ok).toBe("boolean");
          expect(first).toEqual(second);
        },
      ),
      { seed: 20260403, numRuns: 100 },
    );
  });

  // Feature: caller-engine, Property 5: Accepted input is always keypad-safe
  // **Validates: Requirements 10.12, 20.9**
  it("only accepts inputs that are keypad-safe, delimiter-free and GSM-7", () => {
    const explicit = fc.constantFrom("", "   ", "\n\t \r\n", "\uD800", "\uDC00", "a\uD800b", `{"input": "\uD800"}`);
    fc.assert(
      fc.property(
        fc.oneof(
          fc.string({ unit: "binary", maxLength: 10_000 }),
          explicit,
          arbDriftedAction.map((d) => d.text),
        ),
        arbLimits,
        (raw, lims) => {
          const result = normalizeAction(raw, lims);
          if (!result.ok || result.value.action.kind !== "input") return;
          const accepted = result.value.action.input;
          expect(accepted).toMatch(new RegExp(`^[0-9#]{1,${lims.maxInputLength}}$`));
          expect(accepted).not.toContain("*");
          expect(serializeText([accepted]).ok).toBe(true);
          expect(isGsm7Text(accepted)).toBe(true);
        },
      ),
      { seed: 20260405, numRuns: 100 },
    );
  });

  // Feature: caller-engine, Property 4: Drift never loses a valid action
  // **Validates: Requirements 9.1, 9.2, 9.4, 9.5, 9.6, 9.11, 9.12, 10.2, 11.4**
  it("recovers the expected action from any drifted reply", () => {
    // Generated inputs are at most 30 characters and thoughts under 100, so these limits admit all of them.
    const wide: NormalizeLimits = { maxInputLength: 30, maxThoughtLength: 300 };
    fc.assert(
      fc.property(arbDriftedAction, ({ text, expected }) => {
        const result = normalizeAction(text, wide);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.action).toEqual(expected);
      }),
      { seed: 20260404, numRuns: 100 },
    );
  });

  it("round-trips the clean history form without repairs", () => {
    fc.assert(
      fc.property(
        fc.constantFrom("1", "2", "0000000001", "5000", "1234", "#"),
        fc.constantFrom<string | null>("Na balance I go check.", "I will send ₦5,000.", null),
        (inputValue, thought) => {
          const result = normalizeAction(JSON.stringify({ thought, input: inputValue }), limits);
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          expect(result.value.action).toEqual({ kind: "input", input: inputValue, thought });
        },
      ),
      { seed: 20260404, numRuns: 100 },
    );
  });

  it.each(["", "   ", "\uD800"])("handles the explicit case %j", (raw) => {
    for (const lims of [limits, { maxInputLength: 1, maxThoughtLength: 100 }]) {
      const first = normalizeAction(raw, lims);
      expect(typeof first.ok).toBe("boolean");
      expect(normalizeAction(raw, lims)).toEqual(first);
    }
  });
});
