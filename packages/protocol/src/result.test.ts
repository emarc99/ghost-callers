// Unit tests for result.ts: the Result helpers (ok, err) and the ErrorValue
// builder (errorValue). They cover Requirement 2.6 (a function that can't
// produce a value returns an error Result holding an Error_Code and a message)
// and Requirement 19.1 (an error value is plain data with no stack, cause or
// other extras, so it can be written verbatim into committed run JSON). The
// file sits next to its module as <module>.test.ts, per Requirement 1.9.

import { describe, expect, it } from "vitest";
import { err, errorValue, ok } from "./result.js";
import type { ErrorValue, Result } from "./result.js";

const code = "missing_field";
const message = "A field is missing.";

/** Own keys in sorted order, so key-set checks don't depend on insertion order. */
const keysOf = (value: object): string[] => Object.keys(value).sort();

/**
 * An `extra` argument that also carries keys errorValue must ignore, among
 * them `code` and `message`, which would overwrite the real ones if the object
 * were spread into the result. It's a variable, not an object literal, so
 * TypeScript's excess-property check lets it through.
 */
const extraWithUnrelatedKeys = {
  field: "sessionId",
  index: 2,
  code: "hijacked_code",
  message: "hijacked message",
  stack: "at somewhere",
  cause: "something",
  note: "other",
};

describe("ok", () => {
  it("returns exactly { ok: true, value }", () => {
    const result = ok(42);

    expect(result).toStrictEqual({ ok: true, value: 42 });
    expect(keysOf(result)).toEqual(["ok", "value"]);
  });

  it("keeps the value key when the value is undefined", () => {
    const result = ok(undefined);

    expect(result).toStrictEqual({ ok: true, value: undefined });
    expect(keysOf(result)).toEqual(["ok", "value"]);
  });

  it("stores the given object itself, not a copy", () => {
    const payload = { items: [1, 2, 3] };
    const result = ok(payload);

    if (!result.ok) throw new Error("expected an ok result");
    expect(result.value).toBe(payload);
  });
});

describe("err", () => {
  it("returns exactly { ok: false, error }", () => {
    const error = errorValue(code, message, { field: "sessionId" });
    const result = err(error);

    expect(result).toStrictEqual({ ok: false, error });
    expect(keysOf(result)).toEqual(["error", "ok"]);
  });

  it("stores the given error itself, not a copy", () => {
    const error = errorValue(code, message);
    const result = err(error);

    if (result.ok) throw new Error("expected an error result");
    expect(result.error).toBe(error);
  });
});

describe("errorValue", () => {
  it("has exactly the keys code and message when no extras are given", () => {
    const value = errorValue(code, message);

    expect(value).toStrictEqual({ code, message });
    expect(Object.keys(value).sort()).toEqual(["code", "message"]);
  });

  it("adds no keys for an undefined or empty extra argument", () => {
    expect(keysOf(errorValue(code, message, undefined))).toEqual(["code", "message"]);
    expect(keysOf(errorValue(code, message, {}))).toEqual(["code", "message"]);
  });

  it("adds only field when only field is given", () => {
    const value = errorValue(code, message, { field: "sessionId" });

    expect(value).toStrictEqual({ code, message, field: "sessionId" });
    expect(keysOf(value)).toEqual(["code", "field", "message"]);
  });

  it("adds only index when only index is given", () => {
    const value = errorValue(code, message, { index: 3 });

    expect(value).toStrictEqual({ code, message, index: 3 });
    expect(keysOf(value)).toEqual(["code", "index", "message"]);
  });

  it("adds both field and index when both are given", () => {
    const value = errorValue(code, message, { field: "text", index: 3 });

    expect(value).toStrictEqual({ code, message, field: "text", index: 3 });
    expect(keysOf(value)).toEqual(["code", "field", "index", "message"]);
  });

  it("keeps an index of 0 and an empty field name", () => {
    // 0 and "" are falsy, so a truthiness check would wrongly drop them.
    const zeroIndex = errorValue(code, message, { index: 0 });
    const emptyField = errorValue(code, message, { field: "" });

    expect(zeroIndex).toStrictEqual({ code, message, index: 0 });
    expect(keysOf(zeroIndex)).toEqual(["code", "index", "message"]);
    expect(emptyField).toStrictEqual({ code, message, field: "" });
    expect(keysOf(emptyField)).toEqual(["code", "field", "message"]);
  });

  it("adds no key for an extra that is explicitly undefined", () => {
    const bothUndefined = errorValue(code, message, { field: undefined, index: undefined });
    const fieldOnly = errorValue(code, message, { field: "sessionId", index: undefined });
    const indexOnly = errorValue(code, message, { field: undefined, index: 2 });

    expect(keysOf(bothUndefined)).toEqual(["code", "message"]);
    expect(keysOf(fieldOnly)).toEqual(["code", "field", "message"]);
    expect(keysOf(indexOnly)).toEqual(["code", "index", "message"]);
  });

  it("copies only field and index from extra, whatever else it carries", () => {
    const value = errorValue(code, message, extraWithUnrelatedKeys);

    expect(value).toStrictEqual({ code, message, field: "sessionId", index: 2 });
    expect(keysOf(value)).toEqual(["code", "field", "index", "message"]);
  });
});

describe("an error value as JSON", () => {
  const shapes: Array<[label: string, value: ErrorValue]> = [
    ["no extras", errorValue(code, message)],
    ["field only", errorValue(code, message, { field: "sessionId" })],
    ["index only", errorValue(code, message, { index: 3 })],
    ["field and index", errorValue(code, message, { field: "text", index: 3 })],
    ["index 0", errorValue(code, message, { index: 0 })],
    ["empty field name", errorValue(code, message, { field: "" })],
    [
      "explicit undefined extras",
      errorValue(code, message, { field: undefined, index: undefined }),
    ],
    ["unrelated keys in extra", errorValue(code, message, extraWithUnrelatedKeys)],
  ];

  it.each(shapes)("survives a JSON round trip unchanged: %s", (_label, value) => {
    const roundTripped: ErrorValue = JSON.parse(JSON.stringify(value));

    expect(roundTripped).toEqual(value);
    expect(keysOf(roundTripped)).toEqual(keysOf(value));
  });
});

// A Result whose error codes come from a closed set, as every parsing function
// in this package declares.
type CodedResult = Result<number, ErrorValue<"a" | "b">>;

// Narrows on the ok discriminant and reads the error code through the declared union.
const describeResult = (result: CodedResult): string =>
  result.ok ? `value ${result.value}` : `error ${result.error.code}`;

describe("Result typing", () => {
  // These are compile-time checks as much as runtime ones: `pnpm typecheck`
  // compiles this file, so a change to a helper signature that breaks one of
  // the assignments below fails there.
  it("lets ok and err results widen to a Result with a union of error codes", () => {
    const success: CodedResult = ok(1);
    const failure: CodedResult = err(errorValue("a", "message"));

    expect(describeResult(success)).toBe("value 1");
    expect(describeResult(failure)).toBe("error a");
    expect(describeResult(ok(2))).toBe("value 2");
    expect(describeResult(err(errorValue("b", "message")))).toBe("error b");
  });

  it("keeps the literal error code instead of widening it to string", () => {
    const narrow: ErrorValue<"a"> = errorValue("a", "message");
    // @ts-expect-error "c" is outside the "a" | "b" code set
    const outside: CodedResult = err(errorValue("c", "message"));

    expect(narrow.code).toBe("a");
    expect(outside.ok).toBe(false);
  });
});
