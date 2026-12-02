// Unit tests for reply.ts: the Reply_Codec, parseReply and formatReply.
//
// Validates: Requirements 7.2, 7.3, 7.4, 7.5, 7.6, 8.1. The error value tests
// also cover Requirements 2.6, 19.1 and 19.2 for these two functions: a failed
// parse is plain data (a code and a message), and the message is fixed text that
// never contains the body.
//
// A body with a character that is invisible or easy to mistake for another (a
// tab, a no-break space, a byte-order mark, a lone surrogate) is written with
// escapes. Each example has a hand-written label, which becomes the test name.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { formatReply, parseReply } from "./reply.js";
import type { ReplyParseErrorCode, UssdReply } from "./reply.js";
import type { ErrorValue } from "./result.js";
import {
  adversarialText,
  propertyParams,
  replyBody,
  replyLikeBody,
  ussdReply,
} from "./testing/generators.js";

/** A reply body as it goes over the wire, with the reply it stands for. */
type WireExample = readonly [label: string, body: string, reply: UssdReply];

/** A body that parseReply must reject, with the error code it must report. */
type RejectedExample = readonly [label: string, body: string, code: ReplyParseErrorCode];

/** One body that fails with the given error code. */
type FailingBody = readonly [code: ReplyParseErrorCode, body: string];

/** Two different bodies that fail the same check with the given error code. */
type BodyPair = readonly [code: ReplyParseErrorCode, first: string, second: string];

const NAIRA_SIGN = "\u20a6"; // U+20A6

// Stands for the content of a service under test. It appears in no fixed error
// message, so finding it in a message means the message echoed the body.
const MARKER = "QX7MARKERABC";

// Each example runs in both directions: parseReply turns the body into the
// reply, and formatReply turns the reply back into the body.
const WIRE_EXAMPLES: readonly WireExample[] = [
  ["CON with one word of screen text", "CON Menu", { kind: "CON", screenText: "Menu" }],
  ["END with one word of screen text", "END Bye", { kind: "END", screenText: "Bye" }],
  ["CON with empty screen text", "CON ", { kind: "CON", screenText: "" }],
  ["END with empty screen text", "END ", { kind: "END", screenText: "" }],
  [
    "a screen that starts with a newline",
    "CON \n1. Send",
    { kind: "CON", screenText: "\n1. Send" },
  ],
  [
    "a screen of several lines",
    "CON 1. Send\n2. Airtime\n0. Back",
    { kind: "CON", screenText: "1. Send\n2. Airtime\n0. Back" },
  ],
  ["a screen that ends with a newline", "END Bye\n", { kind: "END", screenText: "Bye\n" }],
  // Only the first space belongs to the prefix. The second one is screen text.
  ["two spaces after the keyword", "CON  Menu", { kind: "CON", screenText: " Menu" }],
  // Only the prefix at position 0 is removed.
  [
    "a keyword and a space inside the screen text",
    "END CON Menu",
    { kind: "END", screenText: "CON Menu" },
  ],
  ["a lone surrogate in the screen text", "CON a\ud800b", { kind: "CON", screenText: "a\ud800b" }],
  // Encoding and length are the screen meter's business. They are not format rules.
  [
    "a character outside GSM-7",
    `CON ${NAIRA_SIGN}5,000`,
    { kind: "CON", screenText: `${NAIRA_SIGN}5,000` },
  ],
  [
    "a screen far over the length limit",
    `CON ${"x".repeat(500)}`,
    { kind: "CON", screenText: "x".repeat(500) },
  ],
];

const REJECTED_EXAMPLES: readonly RejectedExample[] = [
  ["the empty body", "", "empty_body"],

  // The keyword is right, but the fourth character is missing or is not U+0020.
  ["CON alone", "CON", "missing_space"],
  ["END alone", "END", "missing_space"],
  ["CON glued to the screen text", "CONMenu", "missing_space"],
  ["END followed by a newline", "END\nBye", "missing_space"],
  ["CON followed by a tab", "CON\tMenu", "missing_space"],
  ["CON followed by a no-break space (U+00A0)", "CON\u00a0Menu", "missing_space"],
  ["END at the start of a longer word", "ENDING", "missing_space"],

  // The body does not start with uppercase CON or END.
  ["lowercase con", "con Menu", "invalid_prefix"],
  ["lowercase end", "end Bye", "invalid_prefix"],
  ["mixed case Con", "Con Menu", "invalid_prefix"],
  ["a space before CON", " CON Menu", "invalid_prefix"],
  ["a byte-order mark before CON", "\ufeffCON Menu", "invalid_prefix"],
  ["a letter before CON", "XCON Menu", "invalid_prefix"],
  ["no keyword", "Menu", "invalid_prefix"],
  ["CON cut short to CO", "CO", "invalid_prefix"],
  ["END cut short to EN", "EN", "invalid_prefix"],
  ["a single C", "C", "invalid_prefix"],
];

// One failing body for each error code. The empty body has nothing to echo, so
// its entry only pins the shape of the error.
const FAILING_BODIES: readonly FailingBody[] = [
  ["empty_body", ""],
  ["missing_space", `CON${MARKER}`],
  ["invalid_prefix", MARKER],
];

// An error message is fixed text, so it is the same whatever the body says.
// Both bodies of a pair start with the same keyword, so a message that names the
// keyword would still match.
const BODY_PAIRS: readonly BodyPair[] = [
  ["missing_space", "CON", `CON${MARKER}`],
  ["invalid_prefix", "Menu", MARKER],
];

/** Parses a body that must be rejected and returns the error. Fails the test if the body is accepted. */
function errorOf(body: string): ErrorValue<ReplyParseErrorCode> {
  const result = parseReply(body);
  if (result.ok) {
    throw new Error(`expected parseReply to reject the body, but it returned kind ${result.value.kind}`);
  }
  return result.error;
}

describe("parseReply", () => {
  // Requirements 7.2, 7.3
  for (const [label, body, reply] of WIRE_EXAMPLES) {
    it(`accepts ${label}`, () => {
      expect(parseReply(body)).toStrictEqual({ ok: true, value: reply });
    });
  }

  // Requirements 7.4, 7.5, 7.6
  for (const [label, body, code] of REJECTED_EXAMPLES) {
    it(`reports ${code} for ${label}`, () => {
      expect(errorOf(body).code).toBe(code);
    });
  }
});

describe("parseReply error values", () => {
  // Requirements 2.6, 19.1
  for (const [code, body] of FAILING_BODIES) {
    it(`${code}: the error holds a code and a message and nothing else`, () => {
      const error = errorOf(body);

      expect(error.code).toBe(code);
      expect(error.message).not.toBe("");
      expect(Object.keys(error).sort()).toEqual(["code", "message"]);
    });
  }

  // Requirements 19.1, 19.2
  for (const [code, body] of FAILING_BODIES) {
    it(`${code}: the message does not contain the body`, () => {
      expect(errorOf(body).message).not.toContain(MARKER);
    });
  }

  for (const [code, first, second] of BODY_PAIRS) {
    it(`${code}: the message is the same for different bodies`, () => {
      const firstError = errorOf(first);
      const secondError = errorOf(second);

      expect(firstError.code).toBe(code);
      expect(secondError.code).toBe(code);
      expect(firstError.message).toBe(secondError.message);
    });
  }

  // Requirement 19.1: the error can be written into committed run JSON as it is.
  for (const [code, body] of FAILING_BODIES) {
    it(`${code}: the error survives a JSON round trip unchanged`, () => {
      const error = errorOf(body);

      expect(JSON.parse(JSON.stringify(error))).toStrictEqual(error);
    });
  }
});

describe("formatReply", () => {
  // Requirement 8.1
  for (const [label, body, reply] of WIRE_EXAMPLES) {
    it(`formats ${label}`, () => {
      expect(formatReply(reply)).toBe(body);
    });
  }

  // Requirements 8.1, 7.2, 7.3: what formatReply writes, parseReply reads back
  // as the same reply.
  it("gives a body that parseReply reads back as the same reply, for every example", () => {
    for (const [label, , reply] of WIRE_EXAMPLES) {
      expect(parseReply(formatReply(reply)), label).toStrictEqual({ ok: true, value: reply });
    }
  });
});

describe("parseReply properties", () => {
  const DOCUMENTED_CODES: readonly string[] = ["empty_body", "missing_space", "invalid_prefix"];

  // Arbitrary bodies: full-Unicode text (astral code points) and text with lone
  // surrogates come first. `replyLikeBody` adds near-valid bodies, so both the
  // ok branch and all three error codes are reached.
  const bodyArb: fc.Arbitrary<string> = fc.oneof(adversarialText, replyLikeBody);

  // Feature: ussd-protocol, Property 4: parseReply never throws
  // Validates: Requirements 7.7, 18.8, 18.9
  it("never throws and returns a documented Result for any body", () => {
    fc.assert(
      fc.property(bodyArb, (body) => {
        const result = parseReply(body);

        expect(typeof result.ok).toBe("boolean");
        if (result.ok) {
          expect(["CON", "END"]).toContain(result.value.kind);
          expect(typeof result.value.screenText).toBe("string");
        } else {
          expect(DOCUMENTED_CODES).toContain(result.error.code);
          expect(typeof result.error.message).toBe("string");
          expect(result.error.message).not.toBe("");
        }
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 14: Reply parsing is strict
  // Validates: Requirements 7.2, 7.3, 7.8
  it("accepts a body exactly when it begins with CON or END and one space, and keeps the rest unchanged", () => {
    fc.assert(
      fc.property(bodyArb, (body) => {
        // The expectation is computed here, without parseReply.
        const expectedOk = body.startsWith("CON ") || body.startsWith("END ");
        const result = parseReply(body);

        expect(result.ok).toBe(expectedOk);
        if (result.ok) {
          expect(result.value).toStrictEqual({ kind: body.slice(0, 3), screenText: body.slice(4) });
        }
      }),
      propertyParams,
    );
  });

  // Bodies for the classification property: the empty body, bodies that start with
  // the keyword but have no space after it, valid-prefix bodies and other bodies.
  const classifiedBodyArb: fc.Arbitrary<string> = fc.oneof(
    replyLikeBody,
    adversarialText,
    fc.constant(""),
    fc.constantFrom("CON", "END", "CONX", "END\n", "CON\tx", "CON\u00a0x"),
  );

  // Feature: ussd-protocol, Property 15: Reply error codes are classified
  // Validates: Requirements 7.4, 7.5, 7.6
  it("classifies a rejected body as empty_body, missing_space or invalid_prefix", () => {
    fc.assert(
      fc.property(classifiedBodyArb, (b) => {
        const result = parseReply(b);

        if (b.startsWith("CON ") || b.startsWith("END ")) {
          expect(result.ok).toBe(true);
          return;
        }

        // The expected code is computed here, without parseReply.
        const expected: ReplyParseErrorCode =
          b === ""
            ? "empty_body"
            : b.startsWith("CON") || b.startsWith("END")
              ? "missing_space"
              : "invalid_prefix";

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(expected);
          expect(result.error.message).not.toBe("");
          if (b.length >= 8) {
            expect(result.error.message.includes(b)).toBe(false);
          }
        }
      }),
      propertyParams,
    );
  });
});

describe("reply round-trip properties", () => {
  // Fixed screen texts that a careless codec could break: empty, newline-only,
  // a leading newline, text that looks like a prefix, and a lone space.
  const anchorReply: fc.Arbitrary<UssdReply> = fc.record(
    {
      kind: fc.constantFrom("CON" as const, "END" as const),
      screenText: fc.constantFrom("", "\n", "\nMenu", "CON ", "END ", "CON CON ", " "),
    },
    { noNullPrototype: true },
  );

  // `ussdReply` covers empty text, text with a leading `\n`, and lone surrogates.
  const replyArb: fc.Arbitrary<UssdReply> = fc.oneof(ussdReply, anchorReply);

  // Feature: ussd-protocol, Property 16: Reply round-trip from reply
  // Validates: Requirements 8.1, 8.2
  it("parses a formatted reply back into the same reply", () => {
    fc.assert(
      fc.property(replyArb, (reply) => {
        const body = formatReply(reply);

        // The expected body is computed here, without formatReply.
        expect(body).toBe(`${reply.kind} ${reply.screenText}`);
        expect(parseReply(body)).toStrictEqual({ ok: true, value: reply });
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 17: Reply round-trip from body
  // Validates: Requirements 8.3
  it("formats a parsed reply back into the same body, for any body parseReply accepts", () => {
    const bodyArb: fc.Arbitrary<string> = fc.oneof(replyLikeBody, replyBody, adversarialText);

    fc.assert(
      fc.property(bodyArb, (b) => {
        const result = parseReply(b);

        if (result.ok) {
          expect(formatReply(result.value)).toBe(b);
        } else {
          // A rejected body has nothing to format back.
          expect(result.ok).toBe(false);
        }
      }),
      propertyParams,
    );
  });

  // Guard: every body from replyBody is accepted, so the ok branch of the
  // property above is known to be reachable.
  it("accepts every formatted body and formats it back unchanged", () => {
    fc.assert(
      fc.property(replyBody, (b) => {
        const result = parseReply(b);

        expect(result.ok).toBe(true);
        if (result.ok) {
          expect(formatReply(result.value)).toBe(b);
        }
      }),
      propertyParams,
    );
  });
});
