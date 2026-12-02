// Unit tests for text.ts: parseText and serializeText, the codec for the USSD
// `text` field (every input so far, joined with `*`).
//
// Validates: Requirements 5.1, 5.2, 6.1, 6.2.
//
// The empty string is the edge case behind several of these examples. A plain
// "".split("*") returns [""], one empty input, but the empty text field means
// no inputs, so parseText returns []. The same fact makes joining lossy for a
// single empty input: [""] and [] both join to "".

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { parseText, serializeText } from "./text.js";
import type { ErrorValue, Result } from "./result.js";
import { adversarialText, astralText, propertyParams } from "./testing/generators.js";

/** The value of an ok result. Fails the test when the result is an error. */
function unwrapOk<T>(result: Result<T, ErrorValue>): T {
  if (!result.ok) {
    throw new Error(`expected an ok result, got the error ${result.error.code}`);
  }
  return result.value;
}

/** The error of a failed result. Fails the test when the result is ok. */
function unwrapError<E extends ErrorValue>(result: Result<unknown, E>): E {
  if (result.ok) {
    throw new Error("expected an error result");
  }
  return result.error;
}

describe("parseText", () => {
  it("returns no inputs for the empty text field", () => {
    // "".split("*") would give [""], which reads as one empty input.
    expect(parseText("")).toStrictEqual([]);
    expect(parseText("")).toHaveLength(0);
  });

  const splitCases: Array<[text: string, inputs: string[]]> = [
    ["1*2*5000", ["1", "2", "5000"]],
    ["1**2", ["1", "", "2"]], // an empty substring between two delimiters is kept
    ["*", ["", ""]], // a lone delimiter has an empty input on each side
    ["1*", ["1", ""]], // a trailing delimiter leaves an empty last input
    ["*1", ["", "1"]], // a leading delimiter leaves an empty first input
    ["5000", ["5000"]], // no delimiter: one input
    [" ", [" "]], // only the empty string means no inputs; a space is one input
  ];

  it.each(splitCases)("splits %j into %j", (text, inputs) => {
    expect(parseText(text)).toStrictEqual(inputs);
  });
});

describe("serializeText", () => {
  const joinCases: Array<[inputs: string[], text: string]> = [
    [[], ""], // no inputs: the empty text field
    [["5000"], "5000"], // one input: no delimiter added
    [["1", "2", "5000"], "1*2*5000"],
    [["1", "", "2"], "1**2"], // an empty input between two others is kept
    [["", ""], "*"], // two empty inputs are separated by one delimiter
  ];

  it.each(joinCases)("joins %j into %j", (inputs, text) => {
    expect(unwrapOk(serializeText(inputs))).toBe(text);
  });

  it("joins one empty input to the same text field as no inputs", () => {
    // [""] and [] both join to "", and parseText("") returns [], so [""] does
    // not survive a round trip. That is why Requirement 6.4 and the round-trip
    // property from inputs only use non-empty inputs.
    expect(unwrapOk(serializeText([""]))).toBe("");
    expect(unwrapOk(serializeText([]))).toBe("");
    expect(parseText(unwrapOk(serializeText([""])))).toStrictEqual([]);
  });

  it("rejects an input that contains the delimiter and names the first such input", () => {
    const error = unwrapError(serializeText(["1", "2*3", "4*"]));

    expect(error.code).toBe("input_contains_delimiter");
    // The input at index 2 also contains a "*", but the one at index 1 comes first.
    expect(error.index).toBe(1);
  });

  it("reports index 0 when the first input is the one with the delimiter", () => {
    const error = unwrapError(serializeText(["*", "2*3"]));

    expect(error.code).toBe("input_contains_delimiter");
    expect(error.index).toBe(0);
  });

  it("returns an error value that is plain data: a code, a message and the index", () => {
    const error = unwrapError(serializeText(["1", "2*3"]));

    expect(Object.keys(error).sort()).toEqual(["code", "index", "message"]);
    expect(error.message.length).toBeGreaterThan(0);
    expect(JSON.parse(JSON.stringify(error))).toStrictEqual(error);
  });

  it("keeps input values out of the error message", () => {
    // Requirements 19.1 and 19.2: the message names the failing index, never
    // anything the caller typed, whether or not that input is the offender.
    const error = unwrapError(serializeText(["QX7BEFORE", "QX7MARKER*"]));

    expect(error.index).toBe(1);
    expect(error.message).not.toContain("QX7BEFORE");
    expect(error.message).not.toContain("QX7MARKER");
  });
});

describe("parseText properties", () => {
  // Non-empty strings rich in "*": a pool weighted towards the delimiter (so
  // strings of only "*", and leading, trailing and doubled "*", all occur),
  // adversarial text made non-empty, and adversarial text wrapped in
  // delimiters.
  const delimiterRichText: fc.Arbitrary<string> = fc.oneof(
    fc.string({
      unit: fc.constantFrom("*", "*", "*", "0", "1", "2", "a", "b"),
      minLength: 1,
    }),
    fc.string({ unit: fc.constant("*"), minLength: 1, maxLength: 8 }),
    adversarialText.filter((text) => text.length > 0),
    fc
      .tuple(
        fc.constantFrom("*", "**", ""),
        adversarialText,
        fc.constantFrom("*", "**", ""),
      )
      .map(([head, middle, tail]) => head + middle + tail)
      .filter((text) => text.length > 0),
  );

  // Feature: ussd-protocol, Property 9: Text parse count invariant
  // Validates: Requirements 5.3
  it("parses a non-empty text field into one more input than it has delimiters", () => {
    fc.assert(
      fc.property(delimiterRichText, (text) => {
        expect(text.length).toBeGreaterThan(0);

        // Counted without split, so the expectation doesn't share parseText's logic.
        const delimiterCount = [...text].filter((char) => char === "*").length;

        expect(parseText(text)).toHaveLength(delimiterCount + 1);
      }),
      propertyParams,
    );
  });

  // Any text field, the empty string included: delimiter-rich text, "" on its
  // own, and adversarial text, which may itself be empty.
  const anyText: fc.Arbitrary<string> = fc.oneof(
    delimiterRichText,
    fc.constant(""),
    adversarialText,
  );

  // Feature: ussd-protocol, Property 10: Text parse delimiter invariant
  // Validates: Requirements 5.4
  it("parses a text field into inputs that hold no delimiter", () => {
    fc.assert(
      fc.property(anyText, (text) => {
        const inputs = parseText(text);

        for (const input of inputs) {
          expect(input.includes("*")).toBe(false);
        }

        // No inputs exactly when the text field is empty.
        expect(inputs.length === 0).toBe(text === "");

        // Putting the delimiters back restores the text field. Joined here
        // directly, without serializeText, so the check stays independent.
        if (text !== "") {
          expect(inputs.join("*")).toBe(text);
        }
      }),
      propertyParams,
    );
  });
});

describe("text round-trip properties", () => {
  // The empty string, strings made only of "*", text with a pool weighted
  // towards the delimiter (leading, trailing and doubled "*"), and adversarial
  // text (astral code points and lone surrogates). The first two are the
  // edge cases: "" parses to [] and "*" parses to ["", ""].
  const roundTripText: fc.Arbitrary<string> = fc.oneof(
    fc.constant(""),
    fc.string({ unit: fc.constant("*") }),
    fc.string({
      unit: fc.constantFrom("*", "*", "*", "0", "1", "2", "a", "b"),
    }),
    adversarialText,
  );

  // Feature: ussd-protocol, Property 11: Text round-trip from text
  // Validates: Requirements 6.3
  //
  // This direction holds for ALL strings, the empty one included: the parsed
  // inputs never contain "*", so serializeText never rejects them, and joining
  // them puts back exactly the delimiters that parseText split on. (The other
  // direction, from inputs, needs non-empty inputs because [""] and [] both
  // join to "".)
  it("serializes the parsed inputs back to the original text field", () => {
    fc.assert(
      fc.property(roundTripText, (t) => {
        expect(serializeText(parseText(t))).toStrictEqual({ ok: true, value: t });
      }),
      propertyParams,
    );
  });

  // One input: well-formed or adversarial text with every "*" removed, made
  // non-empty by falling back to "1" when nothing is left, or a typical menu
  // input.
  const nonEmptyInput: fc.Arbitrary<string> = fc.oneof(
    fc
      .oneof(astralText, adversarialText)
      .map((text) => text.replaceAll("*", ""))
      .map((text) => (text.length > 0 ? text : "1")),
    fc.constantFrom("0", "00", "1", "2", "5000", "98"),
  );

  // The empty list is mixed in explicitly so it is always exercised.
  const inputLists: fc.Arbitrary<string[]> = fc.oneof(
    { weight: 1, arbitrary: fc.constant<string[]>([]) },
    { weight: 6, arbitrary: fc.array(nonEmptyInput, { maxLength: 20 }) },
  );

  // Feature: ussd-protocol, Property 12: Text round-trip from inputs
  // Validates: Requirements 6.4
  //
  // Inputs must be non-empty: [""] and [] both serialize to "", and parseText("")
  // returns [], so [""] can't survive the round trip. The first assertion below
  // documents that; the property then covers every list of non-empty, "*"-free
  // inputs.
  it("parses the serialized inputs back to the original list", () => {
    const emptyInput = serializeText([""]);
    if (!emptyInput.ok) {
      throw new Error("expected serializeText([\"\"]) to be ok");
    }
    expect(parseText(emptyInput.value)).toStrictEqual([]);
    expect(parseText(emptyInput.value)).not.toStrictEqual([""]);

    fc.assert(
      fc.property(inputLists, (inputs) => {
        const serialized = serializeText(inputs);
        if (!serialized.ok) {
          throw new Error(`expected an ok result, got the error ${serialized.error.code}`);
        }
        expect(parseText(serialized.value)).toStrictEqual(inputs);
      }),
      propertyParams,
    );
  });

  // An input with every "*" removed. Empty strings are allowed.
  const cleanInput: fc.Arbitrary<string> = adversarialText.map((text) =>
    text.replaceAll("*", ""),
  );

  // An input with at least one "*": the lone delimiter, a short menu-style
  // value, or adversarial text on both sides of a delimiter.
  const dirtyInput: fc.Arbitrary<string> = fc.oneof(
    fc.constant("*"),
    fc.constant("1*2"),
    fc.tuple(adversarialText, adversarialText).map(([head, tail]) => `${head}*${tail}`),
  );

  // An input list with a known first offender: `before` holds only "*"-free
  // inputs, so the dirty input at index `before.length` is the first one with
  // a delimiter. `after` may hold anything, including more offenders.
  const listWithOffender: fc.Arbitrary<{
    inputs: string[];
    firstBad: number;
    dirty: string;
  }> = fc
    .tuple(
      fc.array(cleanInput, { maxLength: 8 }),
      dirtyInput,
      fc.array(fc.oneof(cleanInput, dirtyInput), { maxLength: 8 }),
    )
    .map(([before, dirty, after]) => ({
      inputs: [...before, dirty, ...after],
      firstBad: before.length,
      dirty,
    }));

  // Feature: ussd-protocol, Property 13: Serialize rejects a delimiter
  // Validates: Requirements 6.2
  it("rejects a list with a delimiter and names the first offending input", () => {
    fc.assert(
      fc.property(listWithOffender, ({ inputs, firstBad, dirty }) => {
        const result = serializeText(inputs);
        if (result.ok) {
          throw new Error("expected an error result");
        }

        const error = result.error;
        expect(error.code).toBe("input_contains_delimiter");
        expect(error.index).toBe(firstBad);

        // The error is plain data: a code, a message and the index.
        expect(Object.keys(error).sort()).toEqual(["code", "index", "message"]);
        expect(error.message.length).toBeGreaterThan(0);

        // No echo of the offending input (long enough to rule out a chance
        // match with the fixed message text).
        if (dirty.length >= 8) {
          expect(error.message).not.toContain(dirty);
        }
      }),
      propertyParams,
    );
  });
});
