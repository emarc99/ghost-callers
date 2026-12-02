// Tests of the package's public surface, imported only through the public
// entry `./index.js` so they also prove the entry re-exports what it should.
// Sub-blocks of `describe("public surface")` hold one property each.

import fc from "fast-check";
import { describe, expect, it } from "vitest";

import * as api from "./index.js";
import {
  adversarialText,
  echoMarkerNumber,
  echoMarkerText,
  httpReply,
  invalidDuration,
  invalidProtocolConfigOverrides,
  loneSurrogateUssdRequest,
  propertyParams,
  protocolConfig,
  protocolConfigOverrides,
  replyLikeBody,
  screenLimits,
  ussdReply,
  validDuration,
  validUssdRequest,
} from "./testing/generators.js";

// ---------------------------------------------------------------------------
// Arguments for determinism: one value of every argument type, drawn per case
// ---------------------------------------------------------------------------

const argsArb = fc.record(
  {
    text: adversarialText,
    request: validUssdRequest,
    loneRequest: loneSurrogateUssdRequest,
    body: adversarialText,
    replyObj: ussdReply,
    replyText: replyLikeBody,
    http: httpReply,
    limits: screenLimits,
    config: protocolConfig,
    overrides: fc.oneof(protocolConfigOverrides, invalidProtocolConfigOverrides),
    duration: fc.oneof(validDuration, invalidDuration, fc.double()),
    inputs: fc.array(adversarialText, { maxLength: 6 }),
    codePoint: fc.oneof(fc.integer({ min: -10, max: 0x110010 }), fc.double()),
  },
  { noNullPrototype: true },
);

type Args = typeof argsArb extends fc.Arbitrary<infer T> ? T : never;

// One thunk per public function (and per optional-argument shape), keyed by a
// name. Every thunk calls the function afresh, so calling it twice exercises
// the function and not a cached value.
const buildCalls = (a: Args): Record<string, () => unknown> => ({
  // result
  ok: () => api.ok(a.request),
  err: () => api.err(a.http),
  errorValue: () =>
    api.errorValue("some_code", a.text, { field: a.replyText, index: a.inputs.length }),
  // gsm7
  isGsm7BasicCodePoint: () => api.isGsm7BasicCodePoint(a.codePoint),
  isGsm7ExtensionCodePoint: () => api.isGsm7ExtensionCodePoint(a.codePoint),
  isGsm7Text: () => api.isGsm7Text(a.text),
  // request
  decodeRequest: () => api.decodeRequest(a.body),
  decodeRequestEncoded: () => api.decodeRequest(api.encodeRequest(a.request)),
  encodeRequest: () => api.encodeRequest(a.request),
  encodeRequestLoneSurrogates: () => api.encodeRequest(a.loneRequest),
  // text
  parseText: () => api.parseText(a.text),
  serializeText: () => api.serializeText(a.inputs),
  // reply
  parseReply: () => api.parseReply(a.replyText),
  formatReply: () => api.formatReply(a.replyObj),
  // http
  validateResponse: () => api.validateResponse(a.http),
  // screen
  measureScreen: () => api.measureScreen(a.text),
  measureScreenWithLimits: () => api.measureScreen(a.text, a.limits),
  measureReply: () => api.measureReply(a.replyObj),
  measureReplyWithLimits: () => api.measureReply(a.replyObj, a.limits),
  // config
  resolveConfig: () => api.resolveConfig(a.overrides),
  resolveConfigNoArgument: () => api.resolveConfig(),
  // timing
  checkReplyDeadline: () => api.checkReplyDeadline(a.duration, a.config),
  checkSessionLifetime: () => api.checkSessionLifetime(a.duration, a.config),
  // back
  classifyInput: () => api.classifyInput(a.text),
  detectWayBack: () => api.detectWayBack(a.text),
});

// Names in the table that are variants of one function, mapped to that function.
const VARIANT_OF: Readonly<Record<string, string>> = {
  decodeRequestEncoded: "decodeRequest",
  encodeRequestLoneSurrogates: "encodeRequest",
  measureScreenWithLimits: "measureScreen",
  measureReplyWithLimits: "measureReply",
  resolveConfigNoArgument: "resolveConfig",
};

// Public functions the table deliberately leaves out. Empty: every function
// exported by the entry is called twice. Add a name here, with a reason, only
// if a function can't be checked this way.
const EXCLUDED_FUNCTIONS: readonly string[] = [];

// ---------------------------------------------------------------------------
// Arguments for totality: adversarial values for every declared parameter type
// ---------------------------------------------------------------------------

// Numbers a caller could pass where a number is declared: NaN, both
// infinities, both zeros, negatives, fractions, huge and tiny doubles,
// integers and valid code points.
const adversarialNumber: fc.Arbitrary<number> = fc.oneof(
  fc.double(),
  fc.constantFrom(
    Number.NaN,
    Number.POSITIVE_INFINITY,
    Number.NEGATIVE_INFINITY,
    0,
    -0,
    -1,
    0.5,
    -0.5,
    Number.MAX_VALUE,
    Number.MIN_VALUE,
    Number.MAX_SAFE_INTEGER,
    Number.MIN_SAFE_INTEGER,
  ),
  fc.integer(),
  fc.integer({ min: -10, max: 0x110010 }),
);

// Strings that contain `*`, so serializeText sees delimiters at any position.
const starBearingText: fc.Arbitrary<string> = fc
  .tuple(adversarialText, adversarialText)
  .map(([before, after]) => `${before}*${after}`);

// Screens rich in `0`, `00` and look-alike tokens, for the way-back detector.
const zeroRichText: fc.Arbitrary<string> = fc
  .array(
    fc.constantFrom("0", "00", "000", "0.00", "0,5", "A", "\u00e9", " ", "\n", ".", ",", "1", "5,000", "\u0253", "\u{1d400}"),
    { maxLength: 12 },
  )
  .map((parts) => parts.join(""));

const adversarialLimits: fc.Arbitrary<api.ScreenLimits> = fc.record(
  { gsm7Septets: adversarialNumber, ucs2Units: adversarialNumber },
  { noNullPrototype: true },
);

const adversarialConfig: fc.Arbitrary<api.ProtocolConfig> = fc.record(
  {
    gsm7Septets: adversarialNumber,
    ucs2Units: adversarialNumber,
    replyDeadlineMs: adversarialNumber,
    sessionLifetimeMs: adversarialNumber,
  },
  { noNullPrototype: true },
);

// Replies whose screen text is adversarial (lone surrogates, astral code points).
const adversarialReply: fc.Arbitrary<api.UssdReply> = fc.record(
  { kind: fc.constantFrom("CON" as const, "END" as const), screenText: adversarialText },
  { noNullPrototype: true },
);

// Override sets whose values are not numbers at all, or are null: what a
// JavaScript caller could pass despite the declared type.
const anyOverrides: fc.Arbitrary<unknown> = fc.oneof(
  fc.constant(null),
  fc.record(
    {
      gsm7Septets: fc.anything(),
      ucs2Units: fc.anything(),
      replyDeadlineMs: fc.anything(),
      sessionLifetimeMs: fc.anything(),
    },
    { requiredKeys: [], noNullPrototype: true },
  ),
  fc.record(
    {
      gsm7Septets: adversarialNumber,
      ucs2Units: adversarialNumber,
      replyDeadlineMs: adversarialNumber,
      sessionLifetimeMs: adversarialNumber,
    },
    { requiredKeys: [], noNullPrototype: true },
  ),
);

const totalityArgsArb = fc.record(
  {
    text: adversarialText,
    zeroText: zeroRichText,
    request: validUssdRequest,
    loneRequest: loneSurrogateUssdRequest,
    replyObj: fc.oneof(ussdReply, adversarialReply),
    limits: screenLimits,
    adversarialLimits,
    config: protocolConfig,
    adversarialConfig,
    overrides: fc.oneof(protocolConfigOverrides, invalidProtocolConfigOverrides),
    anyOverrides,
    duration: fc.oneof(validDuration, invalidDuration, adversarialNumber),
    inputs: fc.array(fc.oneof(adversarialText, starBearingText), { maxLength: 6 }),
    number: adversarialNumber,
  },
  { noNullPrototype: true },
);

type TotalityArgs = typeof totalityArgsArb extends fc.Arbitrary<infer T> ? T : never;

// One thunk per public function (and per argument shape), keyed by a name.
const buildTotalityCalls = (a: TotalityArgs): Record<string, () => unknown> => ({
  // result
  ok: () => api.ok(a.request),
  err: () => api.err(a.text),
  errorValue: () => api.errorValue("some_code", a.text, { field: a.text, index: a.number }),
  // gsm7
  isGsm7BasicCodePoint: () => api.isGsm7BasicCodePoint(a.number),
  isGsm7ExtensionCodePoint: () => api.isGsm7ExtensionCodePoint(a.number),
  isGsm7Text: () => api.isGsm7Text(a.text),
  // request
  encodeRequest: () => api.encodeRequest(a.request),
  encodeRequestLoneSurrogates: () => api.encodeRequest(a.loneRequest),
  // text
  parseText: () => api.parseText(a.text),
  parseTextWithDelimiters: () => api.parseText(a.inputs.join("*")),
  serializeText: () => api.serializeText(a.inputs),
  // reply
  formatReply: () => api.formatReply(a.replyObj),
  // screen
  measureScreen: () => api.measureScreen(a.text),
  measureScreenWithLimits: () => api.measureScreen(a.text, a.limits),
  measureScreenWithAdversarialLimits: () => api.measureScreen(a.text, a.adversarialLimits),
  measureReply: () => api.measureReply(a.replyObj),
  measureReplyWithLimits: () => api.measureReply(a.replyObj, a.limits),
  measureReplyWithAdversarialLimits: () => api.measureReply(a.replyObj, a.adversarialLimits),
  // config
  resolveConfig: () => api.resolveConfig(a.overrides),
  resolveConfigNoArgument: () => api.resolveConfig(),
  resolveConfigAnyValues: () => api.resolveConfig(a.anyOverrides as api.ProtocolConfigOverrides),
  // timing
  checkReplyDeadline: () => api.checkReplyDeadline(a.duration, a.config),
  checkReplyDeadlineAdversarialConfig: () =>
    api.checkReplyDeadline(a.duration, a.adversarialConfig),
  checkSessionLifetime: () => api.checkSessionLifetime(a.duration, a.config),
  checkSessionLifetimeAdversarialConfig: () =>
    api.checkSessionLifetime(a.duration, a.adversarialConfig),
  // back
  classifyInput: () => api.classifyInput(a.text),
  detectWayBack: () => api.detectWayBack(a.text),
  detectWayBackZeroRich: () => api.detectWayBack(a.zeroText),
});

// Table names that are variants of one function, mapped to that function.
const TOTALITY_VARIANT_OF: Readonly<Record<string, string>> = {
  encodeRequestLoneSurrogates: "encodeRequest",
  parseTextWithDelimiters: "parseText",
  measureScreenWithLimits: "measureScreen",
  measureScreenWithAdversarialLimits: "measureScreen",
  measureReplyWithLimits: "measureReply",
  measureReplyWithAdversarialLimits: "measureReply",
  resolveConfigNoArgument: "resolveConfig",
  resolveConfigAnyValues: "resolveConfig",
  checkReplyDeadlineAdversarialConfig: "checkReplyDeadline",
  checkSessionLifetimeAdversarialConfig: "checkSessionLifetime",
  detectWayBackZeroRich: "detectWayBack",
};

// Public functions the totality table leaves out: each has its own dedicated
// never-throws property (Properties 3, 4 and 5), and the shared totality
// property doesn't count toward them (Requirement 18.8).
const TOTALITY_EXCLUDED_FUNCTIONS: readonly string[] = [
  "decodeRequest",
  "parseReply",
  "validateResponse",
];

// Table names whose value is a Result, with the documented error codes of that
// function. ok, err and errorValue are not listed: they build values.
const RESULT_ERROR_CODES: Readonly<Record<string, readonly string[]>> = {
  serializeText: ["input_contains_delimiter"],
  resolveConfig: ["invalid_config"],
  resolveConfigNoArgument: ["invalid_config"],
  resolveConfigAnyValues: ["invalid_config"],
  checkReplyDeadline: ["invalid_duration"],
  checkReplyDeadlineAdversarialConfig: ["invalid_duration"],
  checkSessionLifetime: ["invalid_duration"],
  checkSessionLifetimeAdversarialConfig: ["invalid_duration"],
};

// Asserts `value` is a Result and, when it is an error, that the code is
// documented, the message is a non-empty string and the error survives JSON.
const expectWellFormedResult = (name: string, value: unknown, codes: readonly string[]): void => {
  expect(typeof value, `${name}: result type`).toBe("object");
  expect(value, `${name}: result is not null`).not.toBeNull();
  const result = value as { ok?: unknown; error?: { code?: unknown; message?: unknown } };
  expect(typeof result.ok, `${name}: ok is a boolean`).toBe("boolean");
  if (result.ok === true) return;

  const error = result.error;
  expect(error, `${name}: error value present`).toBeDefined();
  expect(codes, `${name}: documented error code`).toContain(error?.code);
  expect(typeof error?.message, `${name}: message type`).toBe("string");
  expect((error?.message as string).length, `${name}: message is not empty`).toBeGreaterThan(0);
  expect(JSON.parse(JSON.stringify(error)), `${name}: error is JSON-serializable`).toStrictEqual(
    error,
  );
};

describe("public surface", () => {
  describe("determinism", () => {
    it("covers every function exported by the public entry", () => {
      const exportedFunctions = Object.entries(api)
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => name);

      const [sample] = fc.sample(argsArb, { numRuns: 1, seed: 1 });
      expect(sample).toBeDefined();
      if (sample === undefined) return;
      const covered = Object.keys(buildCalls(sample)).map((name) => VARIANT_OF[name] ?? name);

      expect(new Set([...covered, ...EXCLUDED_FUNCTIONS])).toStrictEqual(
        new Set(exportedFunctions),
      );
    });

    // Feature: ussd-protocol, Property 1: Public functions are deterministic
    // Validates: Requirements 2.4
    it("returns deep-equal results for two calls with the same arguments", () => {
      fc.assert(
        fc.property(argsArb, (args) => {
          const calls = buildCalls(args);
          // Arguments are plain data, so a deep clone is an equal but distinct copy.
          const clonedCalls = buildCalls(structuredClone(args));

          for (const [name, call] of Object.entries(calls)) {
            const first = call();
            const second = call();
            expect(second, `${name}: second call`).toStrictEqual(first);

            const fromClone = clonedCalls[name]?.();
            expect(fromClone, `${name}: call on cloned arguments`).toStrictEqual(first);
          }
        }),
        propertyParams,
      );
    });
  });

  describe("totality", () => {
    it("covers every function exported by the public entry", () => {
      const exportedFunctions = Object.entries(api)
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => name);

      const [sample] = fc.sample(totalityArgsArb, { numRuns: 1, seed: 1 });
      expect(sample).toBeDefined();
      if (sample === undefined) return;
      const tableNames = Object.keys(buildTotalityCalls(sample));
      const covered = tableNames.map((name) => TOTALITY_VARIANT_OF[name] ?? name);

      expect(new Set([...covered, ...TOTALITY_EXCLUDED_FUNCTIONS])).toStrictEqual(
        new Set(exportedFunctions),
      );
      // Every Result check names a function that is in the table.
      for (const name of Object.keys(RESULT_ERROR_CODES)) {
        expect(tableNames, `${name} is in the table`).toContain(name);
      }
    });

    // Feature: ussd-protocol, Property 2: Public functions are total
    // Validates: Requirements 2.5
    // decodeRequest, parseReply and validateResponse are excluded on purpose:
    // Properties 3, 4 and 5 check them, and the shared totality property
    // doesn't count toward those (Requirement 18.8).
    it("returns a value without throwing, with documented error codes", () => {
      fc.assert(
        fc.property(totalityArgsArb, (args) => {
          for (const [name, call] of Object.entries(buildTotalityCalls(args))) {
            // A throw here fails the property and fast-check reports the seed.
            const value = call();

            const codes = RESULT_ERROR_CODES[name];
            if (codes !== undefined) expectWellFormedResult(name, value, codes);

            if (name.startsWith("measure")) {
              const measurement = value as { overLimit?: unknown };
              expect(typeof measurement.overLimit, `${name}: overLimit type`).toBe("boolean");
            }
          }
        }),
        propertyParams,
      );
    });
  });

  describe("error messages", () => {
    // A failing call: its name, what it returned, and every string that must
    // not occur in the error (the marker, and for numbers also the absolute value).
    interface FailingCall {
      readonly name: string;
      readonly result: api.Result<unknown, api.ErrorValue>;
      readonly forbidden: readonly string[];
    }

    // Positive statuses that are not 2xx or 5xx, added to the negative numeric markers.
    const EXTRA_NUMERIC_STATUSES: readonly number[] = [12345678.5, 98765432];

    // Negative or non-integer numbers that resolveConfig rejects (98765432 would be valid).
    const EXTRA_INVALID_OVERRIDES: readonly number[] = [12345678.5];

    const textForbidden = (marker: string): readonly string[] => [marker];
    const numberForbidden = (marker: number): readonly string[] => [
      String(marker),
      String(Math.abs(marker)),
    ];

    // Encodes `request`, lets `edit` corrupt the parameters, and returns the body.
    const corruptedBody = (
      request: api.UssdRequest,
      edit: (params: URLSearchParams) => void,
    ): string => {
      const params = new URLSearchParams(api.encodeRequest(request));
      edit(params);
      return params.toString();
    };

    const CONFIG_KEYS = ["gsm7Septets", "ucs2Units", "replyDeadlineMs", "sessionLifetimeMs"] as const;

    const buildFailingCalls = (
      textMarker: string,
      numberMarker: number,
      request: api.UssdRequest,
    ): readonly FailingCall[] => {
      const calls: FailingCall[] = [];
      const text = textForbidden(textMarker);
      const numbers = numberForbidden(numberMarker);

      // decodeRequest: marker in a field value, in the whole body, or in a field name.
      const decodeBodies: ReadonlyArray<readonly [string, string]> = [
        [
          "serviceCode value",
          corruptedBody(request, (p) => p.set("serviceCode", textMarker)),
        ],
        [
          "phoneNumber value",
          corruptedBody(request, (p) => p.set("phoneNumber", textMarker)),
        ],
        [
          "empty sessionId, marker elsewhere",
          corruptedBody(request, (p) => {
            p.set("sessionId", "");
            p.set("serviceCode", textMarker);
            p.set("phoneNumber", textMarker);
            p.set("networkCode", textMarker);
            p.set("text", textMarker);
          }),
        ],
        ["marker-only body", textMarker],
        ["marker name and value body", `${textMarker}=${textMarker}`],
        [
          "marker field name with duplicated sessionId",
          corruptedBody(request, (p) => {
            p.append(textMarker, "x");
            p.append("sessionId", "again");
          }),
        ],
      ];
      for (const [label, body] of decodeBodies) {
        calls.push({
          name: `decodeRequest: ${label}`,
          result: api.decodeRequest(body),
          forbidden: text,
        });
      }

      // serializeText: an input that holds the marker and a delimiter.
      calls.push({
        name: "serializeText: marker*marker",
        result: api.serializeText([`${textMarker}*${textMarker}`]),
        forbidden: text,
      });
      calls.push({
        name: "serializeText: 1, marker*",
        result: api.serializeText(["1", `${textMarker}*`]),
        forbidden: text,
      });

      // parseReply: no prefix, and CON without the space.
      calls.push({ name: "parseReply: marker", result: api.parseReply(textMarker), forbidden: text });
      calls.push({
        name: "parseReply: CON+marker",
        result: api.parseReply(`CON${textMarker}`),
        forbidden: text,
      });

      // validateResponse: numeric status, content type, body, and the 5xx path.
      for (const status of [numberMarker, ...EXTRA_NUMERIC_STATUSES]) {
        calls.push({
          name: `validateResponse: status ${String(status)}`,
          result: api.validateResponse({
            status,
            contentType: `text/plain; ${textMarker}`,
            body: `CON ${textMarker}`,
          }),
          forbidden: numberForbidden(status),
        });
      }
      calls.push({
        name: "validateResponse: marker content type",
        result: api.validateResponse({ status: 200, contentType: textMarker, body: "CON hi" }),
        forbidden: text,
      });
      calls.push({
        name: "validateResponse: marker body",
        result: api.validateResponse({ status: 200, contentType: "text/plain", body: textMarker }),
        forbidden: text,
      });
      calls.push({
        name: "validateResponse: 5xx with marker content type and body",
        result: api.validateResponse({ status: 503, contentType: textMarker, body: textMarker }),
        forbidden: text,
      });

      // resolveConfig: an invalid number, or a string smuggled in through a cast, for each key.
      for (const key of CONFIG_KEYS) {
        for (const value of [numberMarker, ...EXTRA_INVALID_OVERRIDES]) {
          calls.push({
            name: `resolveConfig: ${key} = ${String(value)}`,
            result: api.resolveConfig({ [key]: value }),
            forbidden: numberForbidden(value),
          });
        }
        const smuggled: unknown = { [key]: textMarker };
        calls.push({
          name: `resolveConfig: ${key} = marker string`,
          result: api.resolveConfig(smuggled as api.ProtocolConfigOverrides),
          forbidden: text,
        });
      }

      // Timing checks: a negative numeric marker as the duration.
      calls.push({
        name: "checkReplyDeadline: negative duration",
        result: api.checkReplyDeadline(numberMarker, api.DEFAULT_PROTOCOL_CONFIG),
        forbidden: numbers,
      });
      calls.push({
        name: "checkSessionLifetime: negative duration",
        result: api.checkSessionLifetime(numberMarker, api.DEFAULT_PROTOCOL_CONFIG),
        forbidden: numbers,
      });

      return calls;
    };

    // Feature: ussd-protocol, Property 35: Error messages do not echo input
    // Validates: Requirements 19.1, 19.2, 19.3
    it("never repeats an input value in an error message", () => {
      fc.assert(
        fc.property(
          fc.tuple(echoMarkerText, echoMarkerNumber, validUssdRequest),
          ([textMarker, numberMarker, request]) => {
            const calls = buildFailingCalls(textMarker, numberMarker, request);
            expect(calls.length).toBeGreaterThan(0);

            for (const call of calls) {
              expect(call.result.ok, `${call.name}: call fails`).toBe(false);
              if (call.result.ok) continue;

              const { error } = call.result;
              expect(error.message.length, `${call.name}: message is not empty`).toBeGreaterThan(0);

              const serialized = JSON.stringify(error);
              for (const forbidden of call.forbidden) {
                expect(
                  error.message.includes(forbidden),
                  `${call.name}: message echoes ${forbidden}`,
                ).toBe(false);
                expect(
                  serialized.includes(forbidden),
                  `${call.name}: error value echoes ${forbidden}`,
                ).toBe(false);
              }
            }
          },
        ),
        propertyParams,
      );
    });
  });
});
