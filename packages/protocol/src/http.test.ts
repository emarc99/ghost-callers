// Unit tests for http.ts: the Response_Validator, validateResponse.
//
// Validates: Requirements 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8. The error value
// tests also cover Requirements 19.1 and 19.2 for this function: a failed check
// is plain data (a code and a message), and the message is fixed text that never
// contains the status, the content type or the body.
//
// Property tests for the validator (Properties 5 and 18 to 20) are added to this
// file by later tasks, inside the same top-level describe.
//
// A character that is invisible or easy to mistake for another is written with
// an escape. Each example has a hand-written label, which becomes the test name.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { validateResponse } from "./http.js";
import type { HttpReply, ResponseValidationErrorCode } from "./http.js";
import { parseReply } from "./reply.js";
import type { UssdReply } from "./reply.js";
import type { ErrorValue } from "./result.js";
import {
  adversarialText,
  httpReply,
  otherContentType,
  otherStatus,
  plainTextContentType,
  propertyParams,
  replyBody,
  replyLikeBody,
  serverErrorStatus,
  successStatus,
} from "./testing/generators.js";

/** A reply that passes all three checks. */
const GOOD_BODY = "CON Menu";
const GOOD_CONTENT_TYPE = "text/plain";

// Stands for content from a service under test. It appears in no fixed error
// message, so finding it in a message means the message echoed the input.
const MARKER = "QX7MARKERABC";

/** Builds a reply that passes every check, with the given parts replaced. */
function replyWith(parts: Partial<HttpReply>): HttpReply {
  return { status: 200, contentType: GOOD_CONTENT_TYPE, body: GOOD_BODY, ...parts };
}

/** Validates a reply that must be rejected and returns the error. Fails the test if it is accepted. */
function errorOf(reply: HttpReply): ErrorValue<ResponseValidationErrorCode> {
  const result = validateResponse(reply);
  if (!result.ok) {
    return result.error;
  }
  throw new Error(`expected validateResponse to reject the reply, but it returned kind ${result.value.kind}`);
}

/** Validates a reply that must be accepted and returns the parsed reply. Fails the test if it is rejected. */
function valueOf(reply: HttpReply): UssdReply {
  const result = validateResponse(reply);
  if (result.ok) {
    return result.value;
  }
  throw new Error(`expected validateResponse to accept the reply, but it returned ${result.error.code}`);
}

/** A reply the validator must accept, with the reply it must return. */
type AcceptedExample = readonly [label: string, reply: HttpReply, parsed: UssdReply];

/** A content type the validator must reject. */
type ContentTypeExample = readonly [label: string, contentType: string | null];

/** A status the validator must reject, with the code it must report. */
type StatusExample = readonly [label: string, status: number];

/** A reply the validator must reject, with the code it must report. */
type RejectedExample = readonly [label: string, reply: HttpReply, code: ResponseValidationErrorCode];

const ACCEPTED_EXAMPLES: readonly AcceptedExample[] = [
  ["CON Menu with text/plain", replyWith({}), { kind: "CON", screenText: "Menu" }],
  [
    "END Bye with text/plain",
    replyWith({ body: "END Bye" }),
    { kind: "END", screenText: "Bye" },
  ],
  [
    "text/plain with a charset parameter",
    replyWith({ contentType: "text/plain; charset=utf-8" }),
    { kind: "CON", screenText: "Menu" },
  ],
  [
    "text/plain with a parameter and no space",
    replyWith({ contentType: "text/plain;charset=utf-8" }),
    { kind: "CON", screenText: "Menu" },
  ],
  [
    "text/plain with spaces before the semicolon",
    replyWith({ contentType: "text/plain ; q=1" }),
    { kind: "CON", screenText: "Menu" },
  ],
  [
    "Text/Plain in mixed case",
    replyWith({ contentType: "Text/Plain" }),
    { kind: "CON", screenText: "Menu" },
  ],
  [
    "TEXT/PLAIN in upper case",
    replyWith({ contentType: "TEXT/PLAIN" }),
    { kind: "CON", screenText: "Menu" },
  ],
  [
    "text/plain with spaces around it",
    replyWith({ contentType: "  text/plain  " }),
    { kind: "CON", screenText: "Menu" },
  ],
  ["status 204", replyWith({ status: 204 }), { kind: "CON", screenText: "Menu" }],
  ["status 299", replyWith({ status: 299 }), { kind: "CON", screenText: "Menu" }],
  [
    "an empty screen text",
    replyWith({ body: "END " }),
    { kind: "END", screenText: "" },
  ],
];

const WRONG_CONTENT_TYPES: readonly ContentTypeExample[] = [
  ["null (no Content-Type header)", null],
  ["the empty string", ""],
  ["text/html", "text/html"],
  ["application/json", "application/json"],
  ["text/html with a charset parameter", "text/html; charset=utf-8"],
  ["text/plainx (extra letter at the end)", "text/plainx"],
  ["xtext/plain (extra letter at the start)", "xtext/plain"],
  ["a byte-order mark before text/plain", "\ufefftext/plain"],
  ["a tab before text/plain", "\ttext/plain"],
  ["a no-break space before text/plain", "\u00a0text/plain"],
  ["a dotless i (U+0131) in place of the i", "text/pla\u0131n"],
  ["only a parameter", "; charset=utf-8"],
];

const SERVER_ERROR_STATUSES: readonly StatusExample[] = [
  ["500", 500],
  ["503", 503],
  ["599", 599],
];

const UNEXPECTED_STATUSES: readonly StatusExample[] = [
  ["0", 0],
  ["-1", -1],
  ["100", 100],
  ["199", 199],
  ["300", 300],
  ["302", 302],
  ["404", 404],
  ["600", 600],
  ["a fraction in the 2xx range, 200.5", 200.5],
  ["a fraction in the 2xx range, 201.5", 201.5],
  ["a fraction in the 5xx range, 500.5", 500.5],
  ["NaN", Number.NaN],
  ["Infinity", Number.POSITIVE_INFINITY],
  ["-Infinity", Number.NEGATIVE_INFINITY],
];

// The checks run in the order status, content type, body. Each example has
// several faults, and the reply must report the first one in that order.
const PRECEDENCE_EXAMPLES: readonly RejectedExample[] = [
  [
    "500 with a wrong content type and a bad body",
    { status: 500, contentType: "text/html", body: "Menu" },
    "server_error",
  ],
  [
    "500 with a null content type and an empty body",
    { status: 500, contentType: null, body: "" },
    "server_error",
  ],
  [
    "599 with a wrong content type and a bad body",
    { status: 599, contentType: "application/json", body: "Menu" },
    "server_error",
  ],
  [
    "500 with a valid content type and a valid body",
    { status: 503, contentType: "text/plain", body: "CON Menu" },
    "server_error",
  ],
  [
    "404 with a wrong content type",
    { status: 404, contentType: "text/html", body: "CON Menu" },
    "unexpected_status",
  ],
  [
    "404 with a wrong content type and a bad body",
    { status: 404, contentType: "text/html", body: "Menu" },
    "unexpected_status",
  ],
  [
    "NaN with a null content type and a bad body",
    { status: Number.NaN, contentType: null, body: "" },
    "unexpected_status",
  ],
  [
    "200 with a null content type and a bad body",
    { status: 200, contentType: null, body: "Menu" },
    "wrong_content_type",
  ],
  [
    "200 with a wrong content type and a bad body",
    { status: 200, contentType: "text/html", body: "Menu" },
    "wrong_content_type",
  ],
  [
    "200 with a wrong content type and an empty body",
    { status: 200, contentType: "application/json", body: "" },
    "wrong_content_type",
  ],
  [
    "200 with text/plain and the body Menu",
    { status: 200, contentType: "text/plain", body: "Menu" },
    "invalid_prefix",
  ],
];

// The body check is parseReply itself, so its error code comes back as it is.
const BODY_EXAMPLES: readonly (readonly [label: string, body: string, code: ResponseValidationErrorCode])[] = [
  ["the empty body", "", "empty_body"],
  ["CON alone", "CON", "missing_space"],
  ["END followed by a newline", "END\nBye", "missing_space"],
  ["no keyword", "Menu", "invalid_prefix"],
  ["lowercase con", "con Menu", "invalid_prefix"],
  ["a byte-order mark before CON", "\ufeffCON Menu", "invalid_prefix"],
];

// One failing reply for each error code, with a marker in every part of the
// reply that the code does not look at, so a message that echoed any part of
// the reply would contain the marker.
const ECHO_EXAMPLES: readonly RejectedExample[] = [
  [
    "server_error",
    { status: 500, contentType: MARKER, body: MARKER },
    "server_error",
  ],
  [
    "unexpected_status",
    { status: 98765432, contentType: MARKER, body: MARKER },
    "unexpected_status",
  ],
  [
    "wrong_content_type",
    { status: 200, contentType: MARKER, body: MARKER },
    "wrong_content_type",
  ],
  [
    "empty_body",
    { status: 200, contentType: "text/plain", body: "" },
    "empty_body",
  ],
  [
    "missing_space",
    { status: 200, contentType: "text/plain", body: `CON${MARKER}` },
    "missing_space",
  ],
  [
    "invalid_prefix",
    { status: 200, contentType: "text/plain", body: MARKER },
    "invalid_prefix",
  ],
];

describe("validateResponse", () => {
  describe("accepted replies", () => {
    // Requirements 9.2, 9.3
    for (const [label, reply, parsed] of ACCEPTED_EXAMPLES) {
      it(`accepts ${label} and returns the parsed reply`, () => {
        expect(valueOf(reply)).toStrictEqual(parsed);
        expect(validateResponse(reply)).toStrictEqual({ ok: true, value: parsed });
      });
    }
  });

  describe("content type", () => {
    // Requirement 9.3
    for (const [label, contentType] of WRONG_CONTENT_TYPES) {
      it(`reports wrong_content_type for ${label}`, () => {
        const error = errorOf(replyWith({ contentType }));

        expect(error.code).toBe("wrong_content_type");
      });
    }

    it("checks the content type even when the body is valid", () => {
      expect(errorOf(replyWith({ contentType: "text/html", body: "END Bye" })).code).toBe(
        "wrong_content_type",
      );
    });
  });

  describe("status", () => {
    // Requirement 9.4: a 5xx status is a server error, even with a valid reply.
    for (const [label, status] of SERVER_ERROR_STATUSES) {
      it(`reports server_error for ${label} even with a valid content type and body`, () => {
        expect(errorOf(replyWith({ status })).code).toBe("server_error");
      });
    }

    // Requirement 9.5
    for (const [label, status] of UNEXPECTED_STATUSES) {
      it(`reports unexpected_status for ${label} even with a valid content type and body`, () => {
        expect(errorOf(replyWith({ status })).code).toBe("unexpected_status");
      });
    }

    // Requirement 9.2: 200 and the rest of 2xx pass the status check.
    for (const status of [200, 204, 299]) {
      it(`accepts status ${status} when the rest of the reply is valid`, () => {
        expect(validateResponse(replyWith({ status })).ok).toBe(true);
      });
    }
  });

  describe("body", () => {
    // Requirement 9.7: the parseReply error code is returned as it is.
    for (const [label, body, code] of BODY_EXAMPLES) {
      it(`reports ${code} for ${label} with status 200 and text/plain`, () => {
        expect(errorOf(replyWith({ body })).code).toBe(code);
      });
    }
  });

  describe("precedence", () => {
    // Requirement 9.8: status, then content type, then body.
    for (const [label, reply, code] of PRECEDENCE_EXAMPLES) {
      it(`reports ${code} for ${label}`, () => {
        expect(errorOf(reply).code).toBe(code);
      });
    }
  });

  describe("error values", () => {
    // Requirement 19.1: a code and a message and nothing else, the delegated
    // parseReply errors included.
    for (const [label, reply, code] of ECHO_EXAMPLES) {
      it(`${label}: the error holds a code and a message and nothing else`, () => {
        const error = errorOf(reply);

        expect(error.code).toBe(code);
        expect(error.message).not.toBe("");
        expect(Object.keys(error).sort()).toEqual(["code", "message"]);
      });
    }

    // Requirement 19.1: the error can be written into committed run JSON as it is.
    for (const [label, reply] of ECHO_EXAMPLES) {
      it(`${label}: the error survives a JSON round trip unchanged`, () => {
        const error = errorOf(reply);

        expect(JSON.parse(JSON.stringify(error))).toStrictEqual(error);
      });
    }

    // Requirements 19.1, 19.2: the message names the failing check, never the input.
    for (const [label, reply] of ECHO_EXAMPLES) {
      it(`${label}: the message does not contain the content type or the body`, () => {
        expect(errorOf(reply).message).not.toContain(MARKER);
      });
    }

    for (const status of [12345678.5, 98765432]) {
      it(`unexpected_status: the message does not contain the status ${status}`, () => {
        const error = errorOf(replyWith({ status }));

        expect(error.code).toBe("unexpected_status");
        expect(error.message).not.toContain("12345678");
        expect(error.message).not.toContain("98765432");
        expect(error.message).not.toContain(String(status));
      });
    }

    it("gives the same message for different statuses with the same code", () => {
      const first = errorOf(replyWith({ status: 98765432 }));
      const second = errorOf(replyWith({ status: 404 }));

      expect(first.code).toBe("unexpected_status");
      expect(second.code).toBe("unexpected_status");
      expect(first.message).toBe(second.message);
    });
  });
});

// The six codes validateResponse may report: its own three, then the three
// that parseReply reports for a bad body.
const DOCUMENTED_RESPONSE_CODES: ReadonlySet<string> = new Set<ResponseValidationErrorCode>([
  "server_error",
  "unexpected_status",
  "wrong_content_type",
  "empty_body",
  "missing_space",
  "invalid_prefix",
]);

// Replies built to stress the never-throws property: bodies and content types
// from adversarialText (astral characters, lone surrogates), a missing
// content type, and statuses that are fractions, NaN, infinities, negative
// zero or plain integers.
const adversarialHttpReply: fc.Arbitrary<HttpReply> = fc.record(
  {
    status: fc.oneof(
      fc.double(),
      fc.integer(),
      fc.constantFrom(Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -0, 0, 200, 500),
    ),
    contentType: fc.oneof(adversarialText, fc.constant(null)),
    body: adversarialText,
  },
  { noNullPrototype: true },
);

describe("validateResponse properties", () => {
  // Feature: ussd-protocol, Property 5: validateResponse never throws
  // Validates: Requirements 9.9, 18.8, 18.9
  it("never throws and returns a documented result for any reply", () => {
    fc.assert(
      fc.property(fc.oneof(httpReply, adversarialHttpReply), (reply) => {
        let result: ReturnType<typeof validateResponse>;
        try {
          result = validateResponse(reply);
        } catch (thrown) {
          // Rethrown with a description so fast-check still reports the counterexample.
          throw new Error(
            `validateResponse threw: ${thrown instanceof Error ? thrown.message : "a non-Error value"}`,
          );
        }

        expect(typeof result.ok).toBe("boolean");
        if (result.ok) {
          expect(["CON", "END"]).toContain(result.value.kind);
          expect(typeof result.value.screenText).toBe("string");
        } else {
          expect(DOCUMENTED_RESPONSE_CODES.has(result.error.code)).toBe(true);
          expect(typeof result.error.message).toBe("string");
          expect(result.error.message).not.toBe("");
        }
      }),
      propertyParams,
    );
  });

  // The expectation for Property 18, written without validateResponse, parseReply
  // or any helper from http.ts, so it is an independent statement of the rule.
  const expectedStrictOutcome = (
    reply: HttpReply,
  ): { readonly ok: false } | { readonly ok: true; readonly value: UssdReply } => {
    const statusOk = Number.isInteger(reply.status) && reply.status >= 200 && reply.status <= 299;

    let mediaOk = false;
    if (reply.contentType !== null) {
      const semicolon = reply.contentType.indexOf(";");
      const beforeParameters = semicolon === -1 ? reply.contentType : reply.contentType.slice(0, semicolon);
      const mediaType = beforeParameters
        .replace(/^ +| +$/g, "")
        .replace(/[A-Z]/g, (letter) => letter.toLowerCase());
      mediaOk = mediaType === "text/plain";
    }

    const bodyOk = reply.body.startsWith("CON ") || reply.body.startsWith("END ");

    if (statusOk && mediaOk && bodyOk) {
      const kind = reply.body.slice(0, 3) === "CON" ? "CON" : "END";
      return { ok: true, value: { kind, screenText: reply.body.slice(4) } };
    }
    return { ok: false };
  };

  // Feature: ussd-protocol, Property 18: Response validation is strict
  // Validates: Requirements 9.2, 9.10
  it("accepts a reply exactly when the status, the media type and the body all pass", () => {
    fc.assert(
      fc.property(httpReply, (reply) => {
        const result = validateResponse(reply);
        const expected = expectedStrictOutcome(reply);

        expect(result.ok).toBe(expected.ok);
        if (result.ok && expected.ok) {
          expect(result.value).toStrictEqual(expected.value);
        }
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 18: Response validation is strict
  // Validates: Requirements 9.2, 9.10
  // The same property over replies that always pass all three checks, so the
  // accepting branch is exercised on every run whatever the mix in httpReply.
  it("accepts every reply that passes all three checks and returns the parsed reply", () => {
    const passingReply: fc.Arbitrary<HttpReply> = fc.record(
      { status: successStatus, contentType: plainTextContentType, body: replyBody },
      { noNullPrototype: true },
    );

    fc.assert(
      fc.property(passingReply, (reply) => {
        const result = validateResponse(reply);
        const expected = expectedStrictOutcome(reply);

        expect(expected.ok).toBe(true);
        expect(result.ok).toBe(true);
        if (result.ok && expected.ok) {
          expect(result.value).toStrictEqual(expected.value);
        }
      }),
      propertyParams,
    );
  });

  // The media type of a Content-Type value as the documented rule defines it,
  // written without validateResponse or any helper from http.ts: the text
  // before the first ";", leading and trailing U+0020 spaces removed, ASCII
  // A-Z lowercased. A null content type has no media type.
  const normalisedMediaType = (contentType: string | null): string | null => {
    if (contentType === null) {
      return null;
    }
    const semicolon = contentType.indexOf(";");
    const beforeParameters = semicolon === -1 ? contentType : contentType.slice(0, semicolon);
    return beforeParameters.replace(/^ +| +$/g, "").replace(/[A-Z]/g, (letter) => letter.toLowerCase());
  };

  type FirstFailure = "server_error" | "unexpected_status" | "wrong_content_type" | "body" | "none";

  // The first failing check in the order status, content type, body, written
  // independently of validateResponse. "body" means the status and the content
  // type pass and the body fails; "none" means all three pass.
  const expectedFirstFailure = (reply: HttpReply): FirstFailure => {
    if (Number.isInteger(reply.status) && reply.status >= 500 && reply.status <= 599) {
      return "server_error";
    }
    if (!(Number.isInteger(reply.status) && reply.status >= 200 && reply.status <= 299)) {
      return "unexpected_status";
    }
    if (normalisedMediaType(reply.contentType) !== "text/plain") {
      return "wrong_content_type";
    }
    return reply.body.startsWith("CON ") || reply.body.startsWith("END ") ? "none" : "body";
  };

  const BODY_ERROR_CODES: ReadonlySet<string> = new Set(["empty_body", "missing_space", "invalid_prefix"]);

  // Statuses that fail the status check: 5xx integers or any other non-2xx value.
  const failingStatus: fc.Arbitrary<number> = fc.oneof(otherStatus, serverErrorStatus);

  // Content types that fail the content-type check: null, or a value whose
  // media type is not text/plain. The filter keeps the arbitrary honest even
  // if a generated text happened to normalise to text/plain.
  const failingContentType: fc.Arbitrary<string | null> = fc
    .oneof(otherContentType, fc.constant(null))
    .filter((contentType) => normalisedMediaType(contentType) !== "text/plain");

  // Bodies that fail the body check: they start with neither `CON ` nor `END `.
  const failingBody: fc.Arbitrary<string> = fc
    .oneof(replyLikeBody, adversarialText)
    .filter((body) => !body.startsWith("CON ") && !body.startsWith("END "));

  // The code the status class alone must produce when the status check fails.
  const statusCode = (status: number): "server_error" | "unexpected_status" =>
    Number.isInteger(status) && status >= 500 && status <= 599 ? "server_error" : "unexpected_status";

  // Feature: ussd-protocol, Property 19: Response validation classifies the first failing check
  // Validates: Requirements 9.4, 9.5, 9.6, 9.8
  it("reports the first failing check in the order status, content type, body", () => {
    fc.assert(
      fc.property(httpReply, (reply) => {
        const result = validateResponse(reply);
        const expected = expectedFirstFailure(reply);

        switch (expected) {
          case "server_error":
          case "unexpected_status":
          case "wrong_content_type":
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(result.error.code).toBe(expected);
            }
            break;
          case "body":
            expect(result.ok).toBe(false);
            if (!result.ok) {
              expect(BODY_ERROR_CODES.has(result.error.code)).toBe(true);
            }
            break;
          case "none":
            expect(result.ok).toBe(true);
            break;
        }
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 19: Response validation classifies the first failing check
  // Validates: Requirements 9.4, 9.5, 9.8
  // All three checks fail: only the status class decides the code.
  it("lets the status class decide when the status, content type and body all fail", () => {
    fc.assert(
      fc.property(failingStatus, failingContentType, failingBody, (status, contentType, body) => {
        const result = validateResponse({ status, contentType, body });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(statusCode(status));
        }
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 19: Response validation classifies the first failing check
  // Validates: Requirements 9.6, 9.8
  // The status passes while the content type and body both fail: the content
  // type decides.
  it("reports wrong_content_type when the status passes and the content type and body fail", () => {
    fc.assert(
      fc.property(successStatus, failingContentType, failingBody, (status, contentType, body) => {
        const result = validateResponse({ status, contentType, body });

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe("wrong_content_type");
        }
      }),
      propertyParams,
    );
  });

  // Bodies for Property 20: valid replies, near misses and adversarial text,
  // plus the empty body so all three parseReply error codes occur.
  const delegatedBody: fc.Arbitrary<string> = fc.oneof(
    replyLikeBody,
    replyBody,
    adversarialText,
    fc.constant(""),
  );

  // Feature: ussd-protocol, Property 20: Response validation delegates body errors
  // Validates: Requirements 9.7
  it("returns exactly what parseReply returns for the body when the status and content type pass", () => {
    fc.assert(
      fc.property(
        fc.tuple(successStatus, plainTextContentType, delegatedBody),
        ([status, contentType, body]) => {
          const validated = validateResponse({ status, contentType, body });
          const parsed = parseReply(body);

          expect(validated.ok).toBe(parsed.ok);
          if (validated.ok && parsed.ok) {
            expect(validated.value).toStrictEqual(parsed.value);
          } else if (!validated.ok && !parsed.ok) {
            // The validator passes the parser's error through unchanged.
            expect(validated.error.code).toBe(parsed.error.code);
            expect(validated.error.message).toBe(parsed.error.message);
          }
        },
      ),
      propertyParams,
    );
  });
});
