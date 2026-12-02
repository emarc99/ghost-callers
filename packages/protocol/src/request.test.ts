// Unit tests for request.ts: decodeRequest and encodeRequest, the codec for the
// Africa's Talking USSD callback form body (sessionId, serviceCode,
// phoneNumber, networkCode, text).
//
// Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11,
// 4.1, 4.4, 18.5, 18.6.
//
// Every phone number here derives from one synthetic base number. Invalid and
// boundary numbers are built by string manipulation in code, so no
// non-synthetic number is ever written in this file.

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { decodeRequest, encodeRequest } from "./request.js";
import type { RequestDecodeErrorCode, UssdRequest } from "./request.js";
import type { ErrorValue, Result } from "./result.js";
import {
  PLACEHOLDER_NETWORK_CODE,
  adversarialText,
  extraFormFields,
  hasLoneSurrogate,
  invalidPhoneNumber,
  invalidServiceCode,
  loneSurrogateUssdRequest,
  propertyParams,
  replaceLoneSurrogates,
  syntheticMsisdn,
  validUssdRequest,
} from "./testing/generators.js";

const FIELD_ORDER = ["sessionId", "serviceCode", "phoneNumber", "networkCode", "text"] as const;

type Field = (typeof FIELD_ORDER)[number];

/** A marker no field name, error code or fixed message text contains. */
const MARKER = "QX7MARKERABC";

/** The synthetic base number. Every other number in this file derives from it. */
const BASE_PHONE = "+2348000000001";
/** The base number's digits without the "+": 13 digits. */
const BASE_DIGITS = BASE_PHONE.slice(1);

const baseRequest: UssdRequest = {
  sessionId: "session-1",
  serviceCode: "*919#",
  phoneNumber: BASE_PHONE,
  networkCode: PLACEHOLDER_NETWORK_CODE,
  text: "",
};

type Pair = readonly [name: string, value: string];

/** The five fields of a request as name/value pairs, in the fixed order. */
function pairsOf(request: UssdRequest): Pair[] {
  return FIELD_ORDER.map((field): Pair => [field, request[field]]);
}

/** Builds a form body from name/value pairs, percent-encoding them. */
function bodyOf(pairs: readonly Pair[]): string {
  const params = new URLSearchParams();
  for (const [name, value] of pairs) {
    params.append(name, value);
  }
  return params.toString();
}

/** The base request's body with some field values replaced. */
function bodyWith(overrides: Partial<UssdRequest>): string {
  return bodyOf(pairsOf({ ...baseRequest, ...overrides }));
}

/** The base request's body without one field. */
function bodyWithout(field: Field): string {
  return bodyOf(pairsOf(baseRequest).filter(([name]) => name !== field));
}

/** The base request's body with one extra occurrence of a field. */
function bodyWithDuplicate(field: Field, value: string): string {
  return bodyOf([...pairsOf(baseRequest), [field, value]]);
}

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

/** Decodes a body that must fail and returns the error. */
function decodeError(body: string): ErrorValue<RequestDecodeErrorCode> {
  return unwrapError(decodeRequest(body));
}

/** A phone number with `digitCount` digits: the base digits cut or padded with zeros. */
function phoneWithDigits(digitCount: number): string {
  return `+${BASE_DIGITS.padEnd(digitCount, "0").slice(0, digitCount)}`;
}

describe("decodeRequest", () => {
  describe("a valid body", () => {
    it("decodes the fixture with an empty text", () => {
      const result = decodeRequest(bodyWith({ text: "" }));

      expect(unwrapOk(result)).toStrictEqual({
        sessionId: "session-1",
        serviceCode: "*919#",
        phoneNumber: BASE_PHONE,
        networkCode: PLACEHOLDER_NETWORK_CODE,
        text: "",
      });
    });

    it("decodes the fixture with the text 1*2*5000", () => {
      const result = decodeRequest(bodyWith({ text: "1*2*5000" }));

      expect(unwrapOk(result)).toStrictEqual({ ...baseRequest, text: "1*2*5000" });
    });

    it("decodes a plus sign as a space and %26 as an ampersand", () => {
      const rest = bodyOf(pairsOf(baseRequest).filter(([name]) => name !== "sessionId"));
      const decoded = unwrapOk(decodeRequest(`sessionId=a+b%26c&${rest}`));

      expect(decoded.sessionId).toBe("a b&c");
    });

    it("decodes percent-encoded UTF-8 bytes as characters", () => {
      const rest = bodyOf(pairsOf(baseRequest).filter(([name]) => name !== "text"));
      const decoded = unwrapOk(decodeRequest(`${rest}&text=%C3%A9*%E2%82%A6`));

      expect(decoded.text).toBe("\u00e9*\u20a6");
    });

    it("accepts *384*1234# as a service code", () => {
      const decoded = unwrapOk(decodeRequest(bodyWith({ serviceCode: "*384*1234#" })));

      expect(decoded.serviceCode).toBe("*384*1234#");
    });

    it("accepts an empty text", () => {
      expect(decodeRequest(bodyWith({ text: "" })).ok).toBe(true);
    });
  });

  describe("fields other than the five request fields", () => {
    it("ignores extra fields, a field named ?x, repeated extras and empty-named fields", () => {
      const body = bodyOf([
        ["?x", "1"],
        ["extra", "a"],
        ["extra", "b"],
        ["", "empty-name"],
        ...pairsOf(baseRequest),
        ["", "again"],
        ["trailing", "z"],
      ]);

      expect(unwrapOk(decodeRequest(body))).toStrictEqual(baseRequest);
    });
  });

  describe("a leading question mark", () => {
    it("does not read ?sessionId as sessionId", () => {
      // request.ts prepends one "?" before it calls URLSearchParams. The
      // constructor drops one leading "?" from a string, which suits
      // location.search but not a form body. A form parser keeps the "?" as
      // part of the first field name, so "?sessionId" is a different field
      // from "sessionId" and the real sessionId is missing.
      const body = `?${bodyWith({})}`;

      const error = decodeError(body);

      expect(error.code).toBe("missing_field");
      expect(error.field).toBe("sessionId");
    });
  });

  describe("missing_field", () => {
    it.each(FIELD_ORDER)("reports %s when it is missing", (field) => {
      const error = decodeError(bodyWithout(field));

      expect(error.code).toBe("missing_field");
      expect(error.field).toBe(field);
    });

    it("reports a missing field for an empty body", () => {
      const error = decodeError("");

      expect(error.code).toBe("missing_field");
      expect(error.field).toBe("sessionId");
    });
  });

  describe("duplicate_field", () => {
    it.each(FIELD_ORDER)("reports %s when it appears twice", (field) => {
      const error = decodeError(bodyWithDuplicate(field, baseRequest[field]));

      expect(error.code).toBe("duplicate_field");
      expect(error.field).toBe(field);
    });
  });

  describe("empty_field", () => {
    it("reports an empty sessionId", () => {
      const error = decodeError(bodyWith({ sessionId: "" }));

      expect(error.code).toBe("empty_field");
      expect(error.field).toBe("sessionId");
    });

    it("reports an empty networkCode", () => {
      const error = decodeError(bodyWith({ networkCode: "" }));

      expect(error.code).toBe("empty_field");
      expect(error.field).toBe("networkCode");
    });
  });

  describe("invalid_service_code", () => {
    it("reports a value that is not a service code, naming serviceCode", () => {
      const error = decodeError(bodyWith({ serviceCode: "dial-me" }));

      expect(error.code).toBe("invalid_service_code");
      expect(error.field).toBe("serviceCode");
    });

    it.each([
      ["a trailing newline", "*919#\n"],
      ["no closing #", "*919"],
      ["no opening *", "919#"],
      ["no digits", "*#"],
      ["an empty value", ""],
      ["a letter in a group", "*91a#"],
      ["an empty group", "*919**1#"],
      ["a trailing group separator", "*919*#"],
    ])("rejects %s", (_label, serviceCode) => {
      const error = decodeError(bodyWith({ serviceCode }));

      expect(error.code).toBe("invalid_service_code");
      expect(error.field).toBe("serviceCode");
    });
  });

  describe("invalid_phone_number", () => {
    it("reports a value that is not an E.164 number, naming phoneNumber", () => {
      const error = decodeError(bodyWith({ phoneNumber: "not-a-number" }));

      expect(error.code).toBe("invalid_phone_number");
      expect(error.field).toBe("phoneNumber");
    });

    it.each([
      ["the + dropped", BASE_DIGITS],
      ["a first digit of 0", `+0${BASE_DIGITS.slice(1)}`],
      ["fewer than 8 digits", phoneWithDigits(7)],
      ["more than 15 digits", phoneWithDigits(16)],
      ["a letter inserted", `${BASE_PHONE.slice(0, 8)}a${BASE_PHONE.slice(8)}`],
      ["a space inserted", `${BASE_PHONE.slice(0, 8)} ${BASE_PHONE.slice(8)}`],
      ["a trailing newline", `${BASE_PHONE}\n`],
      ["an empty value", ""],
    ])("rejects a number with %s", (_label, phoneNumber) => {
      const error = decodeError(bodyWith({ phoneNumber }));

      expect(error.code).toBe("invalid_phone_number");
      expect(error.field).toBe("phoneNumber");
    });

    it.each([
      ["8 digits", phoneWithDigits(8)],
      ["13 digits", BASE_PHONE],
      ["15 digits", phoneWithDigits(15)],
    ])("accepts a number with %s", (_label, phoneNumber) => {
      expect(unwrapOk(decodeRequest(bodyWith({ phoneNumber }))).phoneNumber).toBe(phoneNumber);
    });
  });

  describe("precedence", () => {
    it("reports an empty sessionId before a missing phoneNumber", () => {
      const body = bodyOf(
        pairsOf({ ...baseRequest, sessionId: "" }).filter(([name]) => name !== "phoneNumber"),
      );

      const error = decodeError(body);

      expect(error.code).toBe("empty_field");
      expect(error.field).toBe("sessionId");
    });

    it("reports an empty sessionId before a duplicate serviceCode", () => {
      const body = bodyOf([...pairsOf({ ...baseRequest, sessionId: "" }), ["serviceCode", "*919#"]]);

      const error = decodeError(body);

      expect(error.code).toBe("empty_field");
      expect(error.field).toBe("sessionId");
    });

    it("reports an invalid phoneNumber before an empty networkCode", () => {
      const error = decodeError(bodyWith({ phoneNumber: phoneWithDigits(7), networkCode: "" }));

      expect(error.code).toBe("invalid_phone_number");
      expect(error.field).toBe("phoneNumber");
    });

    it("reports an invalid serviceCode before an invalid phoneNumber", () => {
      const error = decodeError(bodyWith({ serviceCode: "*#", phoneNumber: phoneWithDigits(7) }));

      expect(error.code).toBe("invalid_service_code");
    });

    it("reports a duplicate text when no earlier field fails", () => {
      const error = decodeError(bodyWithDuplicate("text", "1"));

      expect(error.code).toBe("duplicate_field");
      expect(error.field).toBe("text");
    });

    it("reports an earlier failure before a duplicate text", () => {
      const body = bodyOf([
        ...pairsOf({ ...baseRequest, phoneNumber: phoneWithDigits(7) }),
        ["text", "1"],
      ]);

      const error = decodeError(body);

      expect(error.code).toBe("invalid_phone_number");
      expect(error.field).toBe("phoneNumber");
    });
  });

  describe("error values", () => {
    const failingBodies: Array<[label: string, body: string]> = [
      ["missing_field", bodyWithout("networkCode")],
      ["duplicate_field", bodyWithDuplicate("sessionId", "other")],
      ["empty_field", bodyWith({ sessionId: "" })],
      ["invalid_service_code", bodyWith({ serviceCode: "*919" })],
      ["invalid_phone_number", bodyWith({ phoneNumber: phoneWithDigits(7) })],
    ];

    it.each(failingBodies)("carries exactly the keys code, message and field: %s", (_label, body) => {
      const error = decodeError(body);

      expect(Object.keys(error).sort()).toEqual(["code", "field", "message"]);
      expect(error.message.length).toBeGreaterThan(0);
    });

    it.each(failingBodies)("survives a JSON round trip unchanged: %s", (_label, body) => {
      const error = decodeError(body);

      expect(JSON.parse(JSON.stringify(error))).toStrictEqual(error);
    });

    it("never repeats a field value in the message", () => {
      const cases: Array<[label: string, body: string]> = [
        ["serviceCode value", bodyWith({ serviceCode: MARKER })],
        ["phoneNumber value", bodyWith({ phoneNumber: MARKER })],
        ["duplicated sessionId value", bodyWithDuplicate("sessionId", MARKER)],
        ["duplicated text value", bodyWithDuplicate("text", MARKER)],
        ["extra field value with a missing field", `${bodyWithout("networkCode")}&extra=${MARKER}`],
        ["extra field value with an empty sessionId", `${bodyWith({ sessionId: "" })}&extra=${MARKER}`],
      ];

      for (const [label, body] of cases) {
        const error = decodeError(body);
        expect(error.message, label).not.toContain(MARKER);
      }
    });

    it("never repeats a field name from the body in the message", () => {
      const error = decodeError(`${bodyWithout("networkCode")}&${MARKER}=1`);

      expect(error.code).toBe("missing_field");
      expect(error.message).not.toContain(MARKER);
      expect(error.field).toBe("networkCode");
    });

    it("never repeats the whole body in the message", () => {
      const body = `${MARKER}=${MARKER}`;

      const error = decodeError(body);

      expect(error.message).not.toContain(MARKER);
    });
  });
});

describe("encodeRequest", () => {
  it("writes each of the five fields once, in the fixed order", () => {
    const body = encodeRequest(baseRequest);
    const names = Array.from(new URLSearchParams(body).keys());

    expect(names).toEqual([...FIELD_ORDER]);
  });

  it("writes the exact form body for a fixture", () => {
    const body = encodeRequest({
      sessionId: "ses 1",
      serviceCode: "*919#",
      phoneNumber: BASE_PHONE,
      networkCode: PLACEHOLDER_NETWORK_CODE,
      text: "1*2",
    });

    // URLSearchParams writes a space as "+", "#" as %23 and "+" as %2B, and
    // leaves "*" and "-" as they are.
    expect(body).toBe(
      `sessionId=ses+1&serviceCode=*919%23&phoneNumber=%2B${BASE_DIGITS}` +
        `&networkCode=${PLACEHOLDER_NETWORK_CODE}&text=1*2`,
    );
  });

  it("writes an empty text as an empty value", () => {
    expect(encodeRequest(baseRequest).endsWith("&text=")).toBe(true);
  });

  it("writes a lone surrogate as %EF%BF%BD and decodes it as U+FFFD", () => {
    const request: UssdRequest = { ...baseRequest, text: "a\uD800b" };

    const body = encodeRequest(request);

    expect(body.endsWith("&text=a%EF%BF%BDb")).toBe(true);
    expect(unwrapOk(decodeRequest(body)).text).toBe("a\uFFFDb");
  });

  it("round-trips &, =, +, %, spaces and non-ASCII characters", () => {
    const request: UssdRequest = {
      sessionId: "s&1=2+3%4 five",
      serviceCode: "*384*1234#",
      phoneNumber: BASE_PHONE,
      networkCode: "net & code=+%\u00e9\u20a6",
      text: "a&b=c+d%e f*\u00e9\u20a6\u{1F44B}",
    };

    expect(unwrapOk(decodeRequest(encodeRequest(request)))).toStrictEqual(request);
  });
});

// Body generators for the never-throws property below.

// Pieces a hostile or broken form body is made of: the five field names, form
// delimiters, truncated and malformed percent escapes, and a synthetic phone
// number (+2348000000001, percent-encoded) so some bodies get close to valid.
const BODY_FRAGMENTS = [
  "sessionId",
  "serviceCode",
  "phoneNumber",
  "networkCode",
  "text",
  "=",
  "&",
  "%",
  "%2",
  "%ZZ",
  "%EF%BF%BD",
  "+",
  "*919#",
  "%2B2348000000001",
  "?",
] as const;

// (a) Arbitrary strings: astral code points and lone surrogates.
const adversarialBody: fc.Arbitrary<string> = adversarialText;

// (b) Strings assembled from form-body fragments and adversarial text.
const fragmentBody: fc.Arbitrary<string> = fc
  .array(fc.oneof(fc.constantFrom(...BODY_FRAGMENTS), adversarialText), { maxLength: 30 })
  .map((parts) => parts.join(""));

// One field value that is either valid for its field or adversarial.
const valueFor = (valid: fc.Arbitrary<string>): fc.Arbitrary<string> =>
  fc.oneof(valid, adversarialText);

const REQUEST_FIELD_NAMES = ["sessionId", "serviceCode", "phoneNumber", "networkCode", "text"] as const;

// (c) A body built with URLSearchParams: the five fields in order with valid or
// adversarial values, followed by a few extra pairs that may repeat a field name.
const urlSearchParamsBody: fc.Arbitrary<string> = fc
  .tuple(
    valueFor(fc.constant("session-1")),
    valueFor(fc.constantFrom("*919#", "*384*1234#")),
    valueFor(syntheticMsisdn),
    valueFor(fc.constant(PLACEHOLDER_NETWORK_CODE)),
    valueFor(fc.constantFrom("", "1", "1*2*5000")),
    fc.array(fc.tuple(fc.constantFrom(...REQUEST_FIELD_NAMES, "extra"), adversarialText), {
      maxLength: 3,
    }),
  )
  .map(([sessionId, serviceCode, phoneNumber, networkCode, text, extras]) => {
    const params = new URLSearchParams();
    params.append("sessionId", sessionId);
    params.append("serviceCode", serviceCode);
    params.append("phoneNumber", phoneNumber);
    params.append("networkCode", networkCode);
    params.append("text", text);
    for (const [name, value] of extras) {
      params.append(name, value);
    }
    return params.toString();
  });

const decodeBody: fc.Arbitrary<string> = fc.oneof(adversarialBody, fragmentBody, urlSearchParamsBody);

const DOCUMENTED_DECODE_CODES: readonly RequestDecodeErrorCode[] = [
  "missing_field",
  "duplicate_field",
  "empty_field",
  "invalid_service_code",
  "invalid_phone_number",
];

describe("decodeRequest never throws", () => {
  // Feature: ussd-protocol, Property 3: decodeRequest never throws
  // Validates: Requirements 3.12, 18.8, 18.9
  it("returns a Result with a documented error code for any body", () => {
    fc.assert(
      fc.property(decodeBody, (body) => {
        // A throw here propagates to fc.assert, which reports the seed and the
        // shrunk counterexample.
        const result = decodeRequest(body);

        if (result.ok) {
          for (const field of FIELD_ORDER) {
            expect(typeof result.value[field]).toBe("string");
          }
          // A decoded request can always be encoded again.
          expect(typeof encodeRequest(result.value)).toBe("string");
        } else {
          expect(DOCUMENTED_DECODE_CODES).toContain(result.error.code);
          expect(result.error.message.length).toBeGreaterThan(0);
        }
      }),
      propertyParams,
    );
  });
});

describe("request round-trip properties", () => {
  // Feature: ussd-protocol, Property 6: Request encode/decode round-trip (well-formed)
  // Validates: Requirements 3.2, 3.3, 3.5, 4.1, 4.2, 4.3
  it("decodes an encoded well-formed request back to the original, with or without extra fields", () => {
    fc.assert(
      fc.property(fc.tuple(validUssdRequest, extraFormFields), ([request, extras]) => {
        // Guard: the property only covers well-formed text, so it can't
        // silently pass on input with lone surrogates.
        for (const field of FIELD_ORDER) {
          expect(hasLoneSurrogate(request[field])).toBe(false);
        }

        const encoded = encodeRequest(request);

        // Each of the five fields is written exactly once, in the fixed order.
        expect([...new URLSearchParams(encoded).keys()]).toEqual([...FIELD_ORDER]);

        // Plain round trip.
        expect(decodeRequest(encoded)).toStrictEqual({ ok: true, value: request });

        // Extras appended after the five fields.
        const appended = new URLSearchParams(encoded);
        for (const [name, value] of extras) {
          appended.append(name, value);
        }
        expect(decodeRequest(appended.toString())).toStrictEqual({ ok: true, value: request });

        // Extras prepended before the five fields.
        const prepended = new URLSearchParams();
        for (const [name, value] of extras) {
          prepended.append(name, value);
        }
        for (const field of FIELD_ORDER) {
          prepended.append(field, request[field]);
        }
        expect(decodeRequest(prepended.toString())).toStrictEqual({ ok: true, value: request });
      }),
      propertyParams,
    );
  });

  // Feature: ussd-protocol, Property 7: Request round-trip replaces lone surrogates with U+FFFD
  // Validates: Requirements 4.4, 4.5
  it("decodes an encoded request with lone surrogates back with each one replaced by U+FFFD", () => {
    fc.assert(
      fc.property(loneSurrogateUssdRequest, (request) => {
        // Guard: sessionId always holds a lone surrogate, so the property
        // can't pass vacuously on well-formed input.
        expect(hasLoneSurrogate(request.sessionId)).toBe(true);

        const encoded = encodeRequest(request);

        // The U+FFFD replacement shows up in the body as its UTF-8 bytes.
        expect(encoded).toContain("%EF%BF%BD");

        const expected: UssdRequest = {
          sessionId: replaceLoneSurrogates(request.sessionId),
          serviceCode: request.serviceCode,
          phoneNumber: request.phoneNumber,
          networkCode: replaceLoneSurrogates(request.networkCode),
          text: replaceLoneSurrogates(request.text),
        };
        const decoded = decodeRequest(encoded);
        expect(decoded).toStrictEqual({ ok: true, value: expected });

        if (decoded.ok) {
          for (const field of FIELD_ORDER) {
            // No lone surrogate survives, so replacing again changes nothing.
            expect(hasLoneSurrogate(decoded.value[field])).toBe(false);
            expect(replaceLoneSurrogates(decoded.value[field])).toBe(decoded.value[field]);
          }
        }
      }),
      propertyParams,
    );
  });
});

// One way to corrupt exactly one field of an encoded request.
type Corruption =
  | { readonly kind: "drop"; readonly field: Field }
  | { readonly kind: "duplicate"; readonly field: Field }
  | { readonly kind: "empty"; readonly field: "sessionId" | "networkCode" }
  | { readonly kind: "badService"; readonly value: string }
  | { readonly kind: "badPhone"; readonly value: string };

const anyField: fc.Arbitrary<Field> = fc.constantFrom(...FIELD_ORDER);

const corruption: fc.Arbitrary<Corruption> = fc.oneof(
  anyField.map((field): Corruption => ({ kind: "drop", field })),
  anyField.map((field): Corruption => ({ kind: "duplicate", field })),
  // An empty text is valid, so only sessionId and networkCode can be emptied.
  fc
    .constantFrom("sessionId" as const, "networkCode" as const)
    .map((field): Corruption => ({ kind: "empty", field })),
  invalidServiceCode.map((value): Corruption => ({ kind: "badService", value })),
  invalidPhoneNumber.map((value): Corruption => ({ kind: "badPhone", value })),
);

describe("request corruption properties", () => {
  // Feature: ussd-protocol, Property 8: Decode classifies a single corruption
  // Validates: Requirements 3.6, 3.7, 3.8, 3.9, 3.10
  it("reports the matching error code and field when exactly one field is corrupted", () => {
    fc.assert(
      fc.property(fc.tuple(validUssdRequest, corruption), ([request, change]) => {
        const params = new URLSearchParams(encodeRequest(request));
        let expectedCode: RequestDecodeErrorCode;
        let expectedField: Field;
        let corruptValue: string | undefined;

        switch (change.kind) {
          case "drop":
            params.delete(change.field);
            expectedCode = "missing_field";
            expectedField = change.field;
            break;
          case "duplicate":
            params.append(change.field, request[change.field]);
            expectedCode = "duplicate_field";
            expectedField = change.field;
            break;
          case "empty":
            params.set(change.field, "");
            expectedCode = "empty_field";
            expectedField = change.field;
            break;
          case "badService":
            params.set("serviceCode", change.value);
            expectedCode = "invalid_service_code";
            expectedField = "serviceCode";
            corruptValue = change.value;
            break;
          case "badPhone":
            params.set("phoneNumber", change.value);
            expectedCode = "invalid_phone_number";
            expectedField = "phoneNumber";
            corruptValue = change.value;
            break;
        }

        const result = decodeRequest(params.toString());

        expect(result.ok).toBe(false);
        if (!result.ok) {
          expect(result.error.code).toBe(expectedCode);
          expect(result.error.field).toBe(expectedField);
          // No echo: a corrupt value of 8 or more characters never appears in the message.
          if (corruptValue !== undefined && corruptValue.length >= 8) {
            expect(result.error.message).not.toContain(corruptValue);
          }
        }
      }),
      propertyParams,
    );
  });
});
