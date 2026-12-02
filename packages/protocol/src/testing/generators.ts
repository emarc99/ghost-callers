// Shared fast-check generators for the protocol package's tests. Test-only:
// no Source_Module and not src/index.ts may import this file, and
// tsconfig.build.json excludes src/testing/**, so none of it reaches dist/ or
// the public API. It imports only Source_Modules (../gsm7.js), so its GSM-7
// character pools come from the same tables the screen meter reads.
//
// Everything here is a pure fast-check arbitrary or a pure helper: no network,
// no LLM, no filesystem, no clock. Only fast-check 4 APIs are used: v4 removed
// the v3 string helpers (the full-Unicode, 16-bit, Unicode-pool and char-pool
// arbitraries), and `fc.string({ unit })` replaces all of them.

import fc from "fast-check";

import {
  GSM7_BASIC_SET,
  GSM7_EXTENSION_SET,
  isGsm7BasicCodePoint,
  isGsm7ExtensionCodePoint,
} from "../gsm7.js";
import type { ProtocolConfig, ProtocolConfigOverrides } from "../config.js";
import type { HttpReply } from "../http.js";
import { formatReply } from "../reply.js";
import type { UssdReply } from "../reply.js";
import type { UssdRequest } from "../request.js";
import type { ScreenLimits } from "../screen.js";

// ---------------------------------------------------------------------------
// Property run parameters
// ---------------------------------------------------------------------------

/**
 * Run parameters that every property test passes to `fc.assert`, as in
 * `fc.assert(fc.property(...), propertyParams)`. 100 runs per property is the
 * minimum in Requirement 18.1; raising `numRuns` here raises it everywhere.
 *
 * There is no fixed `seed`. fast-check picks one per run and prints it with
 * the shrunk counterexample when a property fails, so the failure can be
 * replayed (Requirement 18.3). Never wrap `fc.assert` in `try`/`catch`: that
 * would swallow the report.
 */
export const propertyParams: { readonly numRuns: number } = { numRuns: 100 };

// ---------------------------------------------------------------------------
// GSM-7 text
// ---------------------------------------------------------------------------

// Character pools built from the exported code-point sets, so a change to a
// table changes the generators with it.
const toChars = (codePoints: ReadonlySet<number>): string[] =>
  Array.from(codePoints, (codePoint) => String.fromCodePoint(codePoint));

const gsm7BasicChar: fc.Arbitrary<string> = fc.constantFrom(...toChars(GSM7_BASIC_SET));
const gsm7ExtensionChar: fc.Arbitrary<string> = fc.constantFrom(...toChars(GSM7_EXTENSION_SET));

/** Strings made only of GSM-7 basic-set characters, so every character costs 1 septet. May be empty. */
export const gsm7BasicText: fc.Arbitrary<string> = fc.string({ unit: gsm7BasicChar });

/**
 * GSM-7 text that mixes the basic set with the extension table (form feed,
 * `^ { } \ [ ~ ] |` and the euro sign), which costs 2 septets per extension
 * character. Roughly one character in four comes from the extension table:
 * over half of the generated strings contain one, and form feed turns up in
 * virtually every 100-case run (measured on 300 runs). May be empty. Always
 * satisfies `isGsm7Text`.
 */
export const gsm7Text: fc.Arbitrary<string> = fc.string({
  unit: fc.oneof(
    { weight: 3, arbitrary: gsm7BasicChar },
    { weight: 1, arbitrary: gsm7ExtensionChar },
  ),
});

// ---------------------------------------------------------------------------
// Full-Unicode text and lone surrogates
// ---------------------------------------------------------------------------

/**
 * Full-Unicode text. Most characters lie beyond the Basic Multilingual Plane
 * (two UTF-16 code units each), the rest are BMP characters. Surrogates only
 * ever appear as valid pairs, never alone (checked on 5000 samples). May be empty.
 */
export const astralText: fc.Arbitrary<string> = fc.string({ unit: "binary" });

// One UTF-16 code unit in the given range, as a one-character string.
const codeUnitsBetween = (min: number, max: number): fc.Arbitrary<string> =>
  fc.integer({ min, max }).map((codeUnit) => String.fromCharCode(codeUnit));

const highSurrogateUnit = codeUnitsBetween(0xd800, 0xdbff);
const lowSurrogateUnit = codeUnitsBetween(0xdc00, 0xdfff);
const surrogateUnit = codeUnitsBetween(0xd800, 0xdfff);

// A character that is not a surrogate, so it can't pair with a surrogate next
// to it. The pool includes characters the codecs treat as structure.
const nonSurrogateNeighbour: fc.Arbitrary<string> = fc.constantFrom(
  "x",
  "*",
  "&",
  "=",
  "+",
  "%",
  " ",
  "0",
);

// A surrogate that stays unpaired whatever text surrounds it: a high surrogate
// directly followed by a non-surrogate, or a low surrogate directly preceded
// by one. A high surrogate next to a low one forms a valid pair, so a bare
// surrogate unit is not enough to guarantee a lone one.
const unpairedSurrogate: fc.Arbitrary<string> = fc.oneof(
  fc.tuple(highSurrogateUnit, nonSurrogateNeighbour).map(([high, next]) => high + next),
  fc.tuple(nonSurrogateNeighbour, lowSurrogateUnit).map(([previous, low]) => previous + low),
);

// A stretch of well-formed full-Unicode text, or one surrogate code unit that
// may or may not find a partner among its neighbours.
const textOrSurrogate: fc.Arbitrary<string> = fc.oneof(astralText, surrogateUnit);

/**
 * Text that always contains at least one lone surrogate: a UTF-16 surrogate
 * code unit with no partner beside it. Built as `before + anchor + after`,
 * where the anchor is an unpaired surrogate by construction and `before` and
 * `after` interleave `astralText` fragments with random surrogate code units
 * (which sometimes pair up into valid characters and sometimes stay alone).
 * Check a value with `hasLoneSurrogate`.
 */
export const loneSurrogateText: fc.Arbitrary<string> = fc
  .tuple(
    fc.array(textOrSurrogate, { maxLength: 4 }),
    unpairedSurrogate,
    fc.array(textOrSurrogate, { maxLength: 4 }),
  )
  .map(([before, anchor, after]) => before.join("") + anchor + after.join(""));

/**
 * Arbitrary strings for the never-throws properties: full-Unicode text with
 * astral code points, or text with lone surrogates.
 */
export const adversarialText: fc.Arbitrary<string> = fc.oneof(astralText, loneSurrogateText);

// A high surrogate not followed by a low one, or a low surrogate not preceded
// by a high one. No `u` flag, so the pattern reads UTF-16 code units. Not
// global, so `.test` keeps no state between calls.
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

/** True when `text` contains a UTF-16 surrogate code unit that is not half of a valid pair. */
export function hasLoneSurrogate(text: string): boolean {
  return LONE_SURROGATE.test(text);
}

// ---------------------------------------------------------------------------
// Code points outside both GSM-7 sets
// ---------------------------------------------------------------------------

// BMP characters outside both sets that a real reply may contain or that look
// like a GSM-7 character: the naira sign, the seven smart-punctuation
// characters editors and LLM output produce, and ESC, backtick, DEL,
// no-break space and tab.
const NAMED_OUT_OF_SET_CHARS: readonly string[] = [
  "\u20a6", // naira sign
  "\u2018", // left single quote
  "\u2019", // right single quote
  "\u201c", // left double quote
  "\u201d", // right double quote
  "\u2026", // ellipsis
  "\u2013", // en dash
  "\u2014", // em dash
  "`", // backtick
  "\u001b", // ESC
  "\u007f", // DEL
  "\u00a0", // no-break space
  "\t",
];

// True when the first code point of `char` is in neither GSM-7 set. A lone
// surrogate is its own code point here, and it is in neither set.
const isOutsideBothSets = (char: string): boolean => {
  const codePoint = char.codePointAt(0);
  return (
    codePoint !== undefined &&
    !isGsm7BasicCodePoint(codePoint) &&
    !isGsm7ExtensionCodePoint(codePoint)
  );
};

/**
 * One code point, as a string, that is in neither GSM-7 set, so appending it to
 * GSM-7 text switches the whole text to UCS-2. Draws from astral characters
 * (two UTF-16 code units), lone surrogates (one code unit, such as `"\uD800"`),
 * the naira sign, the smart-punctuation characters, a few look-alikes (ESC,
 * backtick, DEL, no-break space, tab) and other BMP characters, then keeps only
 * values that the membership checks say are outside both sets.
 */
export const outOfSetCodePoint: fc.Arbitrary<string> = fc
  .oneof(
    fc.integer({ min: 0x10000, max: 0x10ffff }).map((codePoint) => String.fromCodePoint(codePoint)),
    surrogateUnit,
    fc.constantFrom(...NAMED_OUT_OF_SET_CHARS),
    codeUnitsBetween(0x0000, 0xd7ff),
    codeUnitsBetween(0xe000, 0xffff),
  )
  .filter(isOutsideBothSets);

// ---------------------------------------------------------------------------
// Synthetic request fields
// ---------------------------------------------------------------------------

/**
 * A phone number in the synthetic range `+2348000000001` to `+2348000000099`
 * and nothing wider (security.md). Every value is a valid E.164 number.
 */
export const syntheticMsisdn: fc.Arbitrary<string> = fc
  .integer({ min: 1, max: 99 })
  .map((suffix) => `+2348000000${String(suffix).padStart(3, "0")}`);

/**
 * The `networkCode` used in fixtures and generated requests. Non-numeric, so
 * it can't be a real operator's code, and non-empty, so a request that carries
 * it passes the `empty_field` check.
 */
export const PLACEHOLDER_NETWORK_CODE: string = "PLACEHOLDER-NETWORK";

const digitGroup: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(..."0123456789"),
  minLength: 1,
  maxLength: 6,
});

/**
 * Dial strings that match the Service_Code grammar `^\*\d+(?:\*\d+)*#$`: a
 * `*`, one to four groups of 1 to 6 digits joined by `*`, then `#`. Examples:
 * `*919#`, `*384*1234#`.
 */
export const serviceCode: fc.Arbitrary<string> = fc
  .array(digitGroup, { minLength: 1, maxLength: 4 })
  .map((groups) => `*${groups.join("*")}#`);

// ---------------------------------------------------------------------------
// Durations
// ---------------------------------------------------------------------------

/**
 * Durations in milliseconds that the timing checks accept: finite and not
 * negative. Mixes integers up to 2^31 - 1, half-millisecond values up to a
 * million, doubles across the whole finite range, and both zeros (`-0` counts
 * as zero, so it is valid).
 */
export const validDuration: fc.Arbitrary<number> = fc.oneof(
  fc.nat(),
  fc.nat({ max: 1_000_000 }).map((ms) => ms + 0.5),
  fc.double({ min: 0, noNaN: true, noDefaultInfinity: true }),
  fc.constantFrom(0, -0),
);

/**
 * Durations that the timing checks reject: negative integers, negative
 * doubles, `Infinity`, `-Infinity` and `NaN`. Never `-0`, which is valid.
 */
export const invalidDuration: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: Number.MIN_SAFE_INTEGER, max: -1 }),
  fc.double({ min: -Number.MAX_VALUE, max: -Number.MIN_VALUE, noNaN: true }),
  fc.constantFrom(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN),
);

// ---------------------------------------------------------------------------
// Echo markers
// ---------------------------------------------------------------------------

/**
 * A string Echo_Marker: `QX7` followed by 5 to 20 characters from `QXZJ79`, so
 * 8 to 23 characters in all. The alphabet is letters and digits only and can't
 * form text that appears in a field name, an error code or a message. It holds
 * no `*`, `&`, `=`, `+`, `%`, `#`, `;` or space, so form decoding and the `*`
 * split of the text field leave it intact. A test plants it in an input and
 * asserts that the error message holds no occurrence of it.
 */
export const echoMarkerText: fc.Arbitrary<string> = fc
  .string({ unit: fc.constantFrom(..."QXZJ79"), minLength: 5, maxLength: 20 })
  .map((tail) => `QX7${tail}`);

/**
 * A numeric Echo_Marker: a negative number whose string form has 8 or more
 * characters, such as `-98765432` or `-12345678.5`. Always negative, so it is
 * an invalid HTTP status (not an integer from 200 to 299 or 500 to 599), an
 * invalid config override (not a positive integer) and an invalid duration
 * alike. Compare with `String(marker)`.
 */
export const echoMarkerNumber: fc.Arbitrary<number> = fc.oneof(
  fc.integer({ min: -999_999_999, max: -1_000_000 }),
  fc.integer({ min: 1_000_000, max: 999_999_999 }).map((whole) => -(whole + 0.5)),
);

/**
 * An Echo_Marker: either a string marker (`echoMarkerText`) or a numeric one
 * (`echoMarkerNumber`). Use the two parts directly when a slot takes only a
 * string or only a number.
 */
export const echoMarker: fc.Arbitrary<string | number> = fc.oneof(echoMarkerText, echoMarkerNumber);

// ---------------------------------------------------------------------------
// Request generators
// ---------------------------------------------------------------------------

// Same shape as LONE_SURROGATE above, with the g flag, so `replace` handles
// every match. Kept apart from the non-global pattern because a global regex
// carries `lastIndex` state between `.test` calls. No `u` flag, so the pattern
// reads UTF-16 code units and leaves valid surrogate pairs alone.
const LONE_SURROGATE_GLOBAL = new RegExp(LONE_SURROGATE.source, "g");

/**
 * Replaces each lone surrogate in `text` with U+FFFD and leaves valid
 * surrogate pairs untouched. This is what `URLSearchParams` does to a value
 * before it is written into a UTF-8 form body, so a test uses it to compute
 * the expected result of a request round trip. Does not use
 * `String.prototype.toWellFormed`, which is ES2024 and outside the ES2023 lib.
 */
export function replaceLoneSurrogates(text: string): string {
  return text.replace(LONE_SURROGATE_GLOBAL, "\uFFFD");
}

// A short run of the characters that form encoding treats specially (`&`, `=`,
// `+`, `%`, space) mixed with plain ASCII. Nothing here is escaped for URLs:
// the point is to stress the codec.
const specialChunk: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom("&", "=", "+", "%", " ", "a", "B", "7", "-", "_", "."),
  maxLength: 6,
});

// Well-formed free text: full-Unicode fragments (astral code points, never a
// lone surrogate) interleaved with the special-character runs. Concatenating
// well-formed strings never creates a lone surrogate. May be empty.
const wellFormedFreeText: fc.Arbitrary<string> = fc
  .array(fc.oneof(astralText, specialChunk), { maxLength: 3 })
  .map((parts) => parts.join(""));

// Free text that always contains a lone surrogate. The anchor from
// `loneSurrogateText` is unpaired by construction, and the well-formed text on
// either side can't pair with it. The filter checks that claim.
const loneFreeText: fc.Arbitrary<string> = fc
  .tuple(wellFormedFreeText, loneSurrogateText, wellFormedFreeText)
  .map(([before, lone, after]) => before + lone + after)
  .filter(hasLoneSurrogate);

// One `text` input: no `*`, so it survives joining. Removing `*` from
// `loneFreeText` can bring a surrogate next to a partner, so a lone-surrogate
// input is not guaranteed to stay lone. That is fine for `text`, which only
// has to be a string.
const withoutDelimiter = (text: string): string => text.replaceAll("*", "");

// The `text` field: zero or more non-empty `*`-free inputs joined with `*`.
// An empty list gives "".
const joinedText = (input: fc.Arbitrary<string>): fc.Arbitrary<string> =>
  fc
    .array(input.map(withoutDelimiter).filter((value) => value.length > 0), { maxLength: 4 })
    .map((inputs) => inputs.join("*"));

// A request whose free-text fields come from the given arbitraries.
// `serviceCode` and `phoneNumber` always stay valid ASCII, and `networkCode`
// always starts with PLACEHOLDER_NETWORK_CODE, so it is never a real
// operator's code and never empty.
const requestFrom = (
  sessionId: fc.Arbitrary<string>,
  networkSuffix: fc.Arbitrary<string>,
  text: fc.Arbitrary<string>,
): fc.Arbitrary<UssdRequest> =>
  // noNullPrototype: fast-check 4 may build records with a null prototype,
  // which a `toStrictEqual` against the decoder's plain object would reject.
  fc.record(
    {
      sessionId,
      serviceCode,
      phoneNumber: syntheticMsisdn,
      networkCode: networkSuffix.map((suffix) => PLACEHOLDER_NETWORK_CODE + suffix),
      text,
    },
    { noNullPrototype: true },
  );

/**
 * Well-formed `UssdRequest` values: no field holds a lone surrogate, so the
 * encode/decode round trip returns the request unchanged. `sessionId` is
 * non-empty free text, `serviceCode` matches the Service_Code grammar,
 * `phoneNumber` is a `syntheticMsisdn`, `networkCode` is
 * `PLACEHOLDER_NETWORK_CODE` plus a free-text suffix (which may be empty), and
 * `text` joins zero or more non-empty `*`-free inputs with `*` (so it is
 * sometimes `""`). Free text draws from `astralText` plus `&`, `=`, `+`, `%`,
 * spaces and plain ASCII, and is not escaped for URLs.
 */
export const validUssdRequest: fc.Arbitrary<UssdRequest> = requestFrom(
  wellFormedFreeText.filter((value) => value.length > 0),
  wellFormedFreeText,
  joinedText(wellFormedFreeText),
);

/**
 * Same shape as `validUssdRequest`, but `sessionId` always contains a lone
 * surrogate (so a property over it can't pass vacuously), and the
 * `networkCode` suffix and `text` mix in lone surrogates too. `serviceCode`
 * and `phoneNumber` stay valid ASCII, because a lone surrogate there makes
 * decoding fail by design. Encoding turns each lone surrogate into U+FFFD, so
 * a round trip returns the request with `replaceLoneSurrogates` applied to
 * `sessionId`, `networkCode` and `text`.
 */
export const loneSurrogateUssdRequest: fc.Arbitrary<UssdRequest> = requestFrom(
  loneFreeText,
  fc.oneof(wellFormedFreeText, loneFreeText),
  joinedText(fc.oneof(wellFormedFreeText, loneFreeText)),
);

// The five callback field names. Extra form fields must avoid all of them.
const REQUEST_FIELD_NAMES: ReadonlySet<string> = new Set([
  "sessionId",
  "serviceCode",
  "phoneNumber",
  "networkCode",
  "text",
]);

/**
 * Extra form fields as `[name, value]` pairs, for a test to append to an
 * encoded request body with `URLSearchParams.append` (the decoder ignores
 * them). Names are non-empty and never one of the five request field names,
 * though near misses such as `text2` and `sessionid` do occur. Values are free
 * text.
 */
export const extraFormFields: fc.Arbitrary<ReadonlyArray<readonly [string, string]>> = fc.array(
  fc.tuple(
    fc
      .oneof(
        wellFormedFreeText,
        fc.constantFrom("extra", "text2", "sessionid", "SessionId", "serviceCode ", "x"),
      )
      .filter((name) => name.length > 0 && !REQUEST_FIELD_NAMES.has(name)),
    wellFormedFreeText,
  ),
  { maxLength: 3 },
);

// The Service_Code grammar, as in request.ts. In JavaScript `$` without the m
// flag matches only at the very end, so a trailing newline fails the match,
// and decodeRequest rejects it the same way.
const SERVICE_CODE_GRAMMAR = /^\*\d+(?:\*\d+)*#$/;

const failsServiceCodeGrammar = (value: string): boolean => !SERVICE_CODE_GRAMMAR.test(value);

/**
 * Strings that fail the Service_Code grammar `^\*\d+(?:\*\d+)*#$`: fixed
 * near misses (empty, `*#`, `**1#`, a missing `#` or leading `*`, letters,
 * whitespace, a trailing newline, an embedded `#`, non-ASCII digits),
 * mutations of a valid `serviceCode`, and `adversarialText`. A final filter
 * keeps only values that really fail the pattern.
 */
export const invalidServiceCode: fc.Arbitrary<string> = fc
  .oneof(
    fc.constantFrom(
      "",
      "*#",
      "**1#",
      "*1**2#",
      "*1*#",
      "*919",
      "919#",
      "#",
      "*",
      "*919# ",
      " *919#",
      "*919#\n",
      "\n*919#",
      "*9 19#",
      "*91a9#",
      "*919#*",
      "*9#19#",
      "#919*",
      "\u002a\u0663#",
    ),
    serviceCode.map((code) => code.slice(0, -1)),
    serviceCode.map((code) => code.slice(1)),
    serviceCode.map((code) => `${code}\n`),
    serviceCode.map((code) => ` ${code}`),
    serviceCode.map((code) => `${code}x`),
    fc.tuple(serviceCode, fc.constantFrom("a", " ", "#", "-", "\t")).map(([code, extra]) => {
      // Insert the extra character just after the leading "*".
      return `*${extra}${code.slice(1)}`;
    }),
    adversarialText,
  )
  .filter(failsServiceCodeGrammar);

// The E.164 shape, as in request.ts: "+", a first digit 1 to 9, then 7 to 14
// more digits.
const E164_SHAPE = /^\+[1-9]\d{7,14}$/;

const failsE164Shape = (value: string): boolean => !E164_SHAPE.test(value);

// Inserts `piece` into `value` at `position`, clamped to the length of `value`.
const insertAt = (value: string, position: number, piece: string): string =>
  value.slice(0, position) + piece + value.slice(position);

const digitRun: fc.Arbitrary<string> = fc.string({
  unit: fc.constantFrom(..."0123456789"),
  minLength: 3,
  maxLength: 8,
});

/**
 * Strings that fail the E.164 shape `^\+[1-9]\d{7,14}$`, built by mutating a
 * `syntheticMsisdn` in code: drop the `+`, make the first digit `0`, cut to
 * fewer than 8 digits, insert a letter or a space, add digits past 15, or
 * use `""` or `+` alone. No literal outside the synthetic range is written
 * here. A final filter keeps only values that really fail the pattern.
 */
export const invalidPhoneNumber: fc.Arbitrary<string> = fc
  .oneof(
    syntheticMsisdn.map((msisdn) => msisdn.slice(1)),
    syntheticMsisdn.map((msisdn) => `+0${msisdn.slice(2)}`),
    fc
      .tuple(syntheticMsisdn, fc.integer({ min: 0, max: 7 }))
      .map(([msisdn, digits]) => msisdn.slice(0, 1 + digits)),
    fc
      .tuple(syntheticMsisdn, fc.integer({ min: 0, max: 14 }), fc.constantFrom("a", "Z", "x", "O"))
      .map(([msisdn, position, letter]) => insertAt(msisdn, position, letter)),
    fc
      .tuple(syntheticMsisdn, fc.integer({ min: 0, max: 14 }))
      .map(([msisdn, position]) => insertAt(msisdn, position, " ")),
    fc.tuple(syntheticMsisdn, digitRun).map(([msisdn, extra]) => msisdn + extra),
    fc.constantFrom("", "+"),
  )
  .filter(failsE164Shape);

// ---------------------------------------------------------------------------
// Reply generators
// ---------------------------------------------------------------------------

// Screen text for a reply. The reply codec keeps screen text byte for byte, so
// anything goes: well-formed Unicode, the empty string, text that starts with
// `\n` (the case a trimming parser would break), and text with lone surrogates.
const replyScreenText: fc.Arbitrary<string> = fc.oneof(
  { weight: 4, arbitrary: astralText },
  { weight: 1, arbitrary: fc.constant("") },
  { weight: 2, arbitrary: astralText.map((text) => `\n${text}`) },
  { weight: 1, arbitrary: loneSurrogateText },
);

/**
 * Valid `UssdReply` values: a `CON` or `END` kind and any screen text. The
 * screen text is full-Unicode text (astral code points, no lone surrogates),
 * `""`, text that starts with `\n`, or text with lone surrogates, so a round
 * trip through `formatReply` and `parseReply` must keep every one of them
 * unchanged. Records have a plain-object prototype, so `toStrictEqual` against
 * a parsed reply holds.
 */
export const ussdReply: fc.Arbitrary<UssdReply> = fc.record(
  {
    kind: fc.constantFrom("CON" as const, "END" as const),
    screenText: replyScreenText,
  },
  { noNullPrototype: true },
);

/**
 * Valid reply bodies: `formatReply` applied to a `ussdReply`, so every value
 * starts with `CON ` or `END ` and `parseReply` accepts it.
 */
export const replyBody: fc.Arbitrary<string> = ussdReply.map(formatReply);

// The first characters of a body that is, or is almost, a valid reply: both
// valid prefixes, the keywords without the space, wrong case, a leading space,
// a byte-order mark before the keyword, and no prefix at all.
const replyPrefix: fc.Arbitrary<string> = fc.constantFrom(
  "CON ",
  "END ",
  "CON",
  "END",
  "con ",
  " CON ",
  "\uFEFFCON ",
  "",
);

/**
 * Bodies that look like replies but may not be valid: one of `CON `, `END `,
 * `CON`, `END`, `con `, ` CON `, `\uFEFFCON ` or no prefix, followed by
 * `adversarialText` (full-Unicode text or text with lone surrogates), plus the
 * empty string. Valid and invalid bodies both turn up often, and all three
 * `parseReply` errors (`empty_body`, `missing_space`, `invalid_prefix`) occur.
 * Feeds Properties 14 and 15 and the `body` of the `httpReply` generator.
 */
export const replyLikeBody: fc.Arbitrary<string> = fc.oneof(
  { weight: 9, arbitrary: fc.tuple(replyPrefix, adversarialText).map(([prefix, text]) => prefix + text) },
  { weight: 1, arbitrary: fc.constant("") },
);

// ---------------------------------------------------------------------------
// HTTP reply generators
// ---------------------------------------------------------------------------

/**
 * Statuses the validator accepts: integers from 200 to 299. Used on its own
 * by tests that need the status check to pass (Properties 18, 19 and 20).
 */
export const successStatus: fc.Arbitrary<number> = fc.integer({ min: 200, max: 299 });

/**
 * Statuses that are server errors: integers from 500 to 599. The validator
 * reports every one of them as `server_error` (Properties 18 and 19).
 */
export const serverErrorStatus: fc.Arbitrary<number> = fc.integer({ min: 500, max: 599 });

/**
 * Statuses that are neither 2xx nor 5xx, so the validator reports
 * `unexpected_status` (Properties 18 and 19): integers below 200 (negative
 * ones included), from 300 to 499 and from 600 up; non-integer doubles
 * (fractions near the 2xx and 5xx ranges such as `200.5` and `500.5`, and
 * arbitrary doubles that are not whole numbers); `Infinity`, `-Infinity` and
 * `NaN`. No value is ever an integer in 200..299 or 500..599.
 */
export const otherStatus: fc.Arbitrary<number> = fc.oneof(
  { weight: 4, arbitrary: fc.integer({ min: 100, max: 199 }) },
  { weight: 4, arbitrary: fc.integer({ min: 300, max: 499 }) },
  { weight: 2, arbitrary: fc.integer({ min: 600, max: 999 }) },
  { weight: 1, arbitrary: fc.integer({ min: -1000, max: 99 }) },
  { weight: 1, arbitrary: fc.integer({ min: 1000, max: 100_000 }) },
  { weight: 2, arbitrary: fc.integer({ min: 200, max: 599 }).map((whole) => whole + 0.5) },
  {
    weight: 2,
    arbitrary: fc
      .double({ min: -1_000_000, max: 1_000_000, noNaN: true, noDefaultInfinity: true })
      .filter((value) => !Number.isInteger(value)),
  },
  {
    weight: 2,
    arbitrary: fc.constantFrom(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN),
  },
);

/**
 * Any HTTP status the validator may be given: 2xx integers (weight 6), 5xx
 * integers (3) and `otherStatus` values (5), so each status class turns up
 * often. Typed `number`, not an integer type, because `otherStatus` includes
 * fractions, infinities and `NaN`. Feeds Properties 5, 18 and 19.
 */
export const httpStatus: fc.Arbitrary<number> = fc.oneof(
  { weight: 6, arbitrary: successStatus },
  { weight: 3, arbitrary: serverErrorStatus },
  { weight: 5, arbitrary: otherStatus },
);

// Spellings of the media type text/plain: the case variants the ASCII
// case-insensitive comparison must accept.
const PLAIN_TEXT_SPELLINGS: readonly string[] = ["text/plain", "Text/Plain", "TEXT/PLAIN", "tEXT/pLAIN"];

// What may follow the media type: nothing, parameters, a bare `;`, and a `;`
// followed by any text (everything after the first `;` is ignored).
const plainTextParameters: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constant("") },
  {
    weight: 4,
    arbitrary: fc.constantFrom(
      "; charset=utf-8",
      ";charset=UTF-8",
      " ; charset=utf-8",
      "; format=flowed; delsp=yes",
      ";",
      "; ",
    ),
  },
  { weight: 1, arbitrary: adversarialText.map((text) => `;${text}`) },
);

// Zero to two U+0020 spaces, the only whitespace the media type check trims.
const spaces: fc.Arbitrary<string> = fc.nat({ max: 2 }).map((count) => " ".repeat(count));

/**
 * `Content-Type` values whose media type is `text/plain`, so the content-type
 * check passes: any ASCII case, zero to two spaces on each side of the media
 * type, and optional parameters after the first `;` (`; charset=utf-8`, a
 * space before the `;`, a bare `;`, or a `;` followed by arbitrary text).
 * Feeds Properties 18, 19 and 20.
 */
export const plainTextContentType: fc.Arbitrary<string> = fc
  .tuple(spaces, fc.constantFrom(...PLAIN_TEXT_SPELLINGS), spaces, plainTextParameters)
  .map(([before, media, after, parameters]) => before + media + after + parameters);

// Values that look like text/plain but are not: a longer or shorter type, a
// prefix, a dotless i, a byte-order mark, or whitespace other than U+0020
// around the type. The check trims U+0020 only, so each of these fails it.
const NOT_PLAIN_TEXT_CONTENT_TYPES: readonly string[] = [
  "text/html",
  "application/json",
  "text/plainx",
  "xtext/plain",
  "text/pla\u0131n",
  "",
  "\uFEFFtext/plain",
  "\ttext/plain",
  "text/plain\n",
  "text/plain\u00a0; charset=utf-8",
  "text/",
  "plain",
  "text/plain,text/html",
];

/**
 * `Content-Type` values whose media type is not `text/plain`, so the
 * content-type check fails: fixed near misses (`text/html`, `text/plainx`,
 * `xtext/plain`, a dotless i, `""`, a byte-order mark, tab or no-break space
 * around the type) and `adversarialText`. Never `null`; use `httpContentType`
 * for that. Feeds Properties 18 and 19.
 */
export const otherContentType: fc.Arbitrary<string> = fc.oneof(
  { weight: 3, arbitrary: fc.constantFrom(...NOT_PLAIN_TEXT_CONTENT_TYPES) },
  { weight: 1, arbitrary: adversarialText },
);

/**
 * Any `Content-Type` value: `plainTextContentType` (weight 6, so the
 * content-type check passes often), `null` for a missing header (1) and
 * `otherContentType` (3). Feeds Properties 5, 18, 19 and 20.
 */
export const httpContentType: fc.Arbitrary<string | null> = fc.oneof(
  { weight: 6, arbitrary: plainTextContentType },
  { weight: 1, arbitrary: fc.constant(null) },
  { weight: 3, arbitrary: otherContentType },
);

/**
 * Any response body: valid `CON `/`END ` bodies from `replyBody` (weight 5),
 * `replyLikeBody` values, which are valid or fail with `empty_body`,
 * `missing_space` or `invalid_prefix` (3), and `adversarialText` (1). Feeds
 * Properties 5, 18, 19 and 20.
 */
export const httpBody: fc.Arbitrary<string> = fc.oneof(
  { weight: 5, arbitrary: replyBody },
  { weight: 3, arbitrary: replyLikeBody },
  { weight: 1, arbitrary: adversarialText },
);

/**
 * `HttpReply` values that cover every `validateResponse` outcome: `status`
 * from `httpStatus` (2xx, 5xx, other integers, fractions, `Infinity`,
 * `-Infinity`, `NaN`), `contentType` from `httpContentType` (`text/plain`
 * variants, `null`, other media types, arbitrary text) and `body` from
 * `httpBody`. Roughly one value in six passes all three checks, and each
 * of the six error codes occurs. Records have a plain-object prototype. Feeds
 * Properties 5, 18, 19 and 20.
 */
export const httpReply: fc.Arbitrary<HttpReply> = fc.record(
  {
    status: httpStatus,
    contentType: httpContentType,
    body: httpBody,
  },
  { noNullPrototype: true },
);

// ---------------------------------------------------------------------------
// Screen limit generators
// ---------------------------------------------------------------------------

// One screen ceiling: a positive integer, mostly small so typical generated
// screens land on both sides of it, with a cluster around the default value
// for that encoding and a rare large value that no screen exceeds.
const screenLimit = (nearDefault: { readonly min: number; readonly max: number }): fc.Arbitrary<number> =>
  fc.oneof(
    { weight: 6, arbitrary: fc.integer({ min: 1, max: 400 }) },
    { weight: 3, arbitrary: fc.integer(nearDefault) },
    { weight: 1, arbitrary: fc.integer({ min: 401, max: 10_000 }) },
  );

/**
 * Valid `ScreenLimits` values: two independent positive integers. Each is
 * mostly drawn from 1 to 400 (weight 6), with a cluster around the default
 * (weight 3: 170 to 190 for `gsm7Septets`, 70 to 90 for `ucs2Units`) and a
 * rare larger value up to 10000 (weight 1). Short and long screens therefore
 * fall both over and within the limit often. Records have a plain-object
 * prototype. Feeds Property 27 (over-limit flag).
 */
export const screenLimits: fc.Arbitrary<ScreenLimits> = fc.record(
  {
    gsm7Septets: screenLimit({ min: 170, max: 190 }),
    ucs2Units: screenLimit({ min: 70, max: 90 }),
  },
  { noNullPrototype: true },
);

// ---------------------------------------------------------------------------
// Protocol config generators
// ---------------------------------------------------------------------------

/**
 * The four config keys in the fixed order `resolveConfig` checks them. The
 * oracle `firstInvalidConfigKey` walks this tuple, so it is written here and
 * not read from `config.ts`.
 */
const CONFIG_KEYS = ["gsm7Septets", "ucs2Units", "replyDeadlineMs", "sessionLifetimeMs"] as const;

type ConfigKey = (typeof CONFIG_KEYS)[number];

// A positive integer up to `max`: mostly in 1..max, with the smallest valid
// value and the largest safe integer turning up now and then.
const positiveIntegerUpTo = (max: number): fc.Arbitrary<number> =>
  fc.oneof(
    { weight: 8, arbitrary: fc.integer({ min: 1, max }) },
    { weight: 1, arbitrary: fc.constant(1) },
    { weight: 1, arbitrary: fc.constant(Number.MAX_SAFE_INTEGER) },
  );

const configScreenLimit: fc.Arbitrary<number> = positiveIntegerUpTo(400);
const configTiming: fc.Arbitrary<number> = positiveIntegerUpTo(300_000);

/**
 * Full `ProtocolConfig` values: four positive integers. The two screen limits
 * (`gsm7Septets`, `ucs2Units`) are mostly 1 to 400 and the two timings
 * (`replyDeadlineMs`, `sessionLifetimeMs`) mostly 1 to 300000, each with an
 * occasional `1` or `Number.MAX_SAFE_INTEGER`. Records have a plain-object
 * prototype. Feeds Property 30 (timing boundary comparison) and any test that
 * needs a valid config.
 */
export const protocolConfig: fc.Arbitrary<ProtocolConfig> = fc.record(
  {
    gsm7Septets: configScreenLimit,
    ucs2Units: configScreenLimit,
    replyDeadlineMs: configTiming,
    sessionLifetimeMs: configTiming,
  },
  { noNullPrototype: true },
);

/**
 * Valid override sets: each of the four keys is either present with a positive
 * integer or missing from the object (never present with `undefined`), so all
 * 16 shapes occur, including the empty object `{}`, which is also mixed in
 * explicitly. Values come from the same ranges as `protocolConfig`. Records
 * have a plain-object prototype. Feeds Property 28 (config override merge).
 */
export const protocolConfigOverrides: fc.Arbitrary<ProtocolConfigOverrides> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record(
      {
        gsm7Septets: configScreenLimit,
        ucs2Units: configScreenLimit,
        replyDeadlineMs: configTiming,
        sessionLifetimeMs: configTiming,
      },
      { requiredKeys: [], noNullPrototype: true },
    ),
  },
  { weight: 1, arbitrary: fc.constant(null).map((): ProtocolConfigOverrides => ({})) },
);

// A value the resolver must reject: zero, negative zero, a negative integer,
// a fraction, an infinity or NaN.
const invalidConfigValue: fc.Arbitrary<number> = fc.oneof(
  { weight: 2, arbitrary: fc.constantFrom(0, -0, 0.5, 1.5, Number.NaN) },
  { weight: 1, arbitrary: fc.constantFrom(Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY) },
  { weight: 2, arbitrary: fc.integer({ min: Number.MIN_SAFE_INTEGER, max: -1 }) },
  { weight: 2, arbitrary: fc.integer({ min: 1, max: 1_000_000 }).map((whole) => whole + 0.5) },
  {
    weight: 2,
    arbitrary: fc
      .double({ noNaN: true, noDefaultInfinity: true })
      .filter((value) => !Number.isInteger(value)),
  },
);

// Each key absent, or present with a valid or an invalid value.
const mixedConfigValue: fc.Arbitrary<number> = fc.oneof(
  { weight: 1, arbitrary: configScreenLimit },
  { weight: 1, arbitrary: invalidConfigValue },
);

/**
 * Override sets with at least one invalid value. Each key is absent, a valid
 * positive integer or an invalid number (`0`, `-0`, a negative integer, a
 * fraction such as `0.5` or `1.5`, `Infinity`, `-Infinity` or `NaN`), and one
 * randomly chosen key is then forced to an invalid value, so no set passes
 * vacuously. Roughly 80% of the values have two or more invalid keys (measured
 * on 2000 samples), which exercises the first-in-order rule. The validity rule is
 * `Number.isInteger(v) && v > 0`, so `-0` is invalid. Use
 * `firstInvalidConfigKey` as the oracle for the key the error must name. Feeds
 * Property 29 (invalid overrides) and Property 35 (no echo of a bad override).
 */
export const invalidProtocolConfigOverrides: fc.Arbitrary<ProtocolConfigOverrides> = fc
  .tuple(
    fc.record(
      {
        gsm7Septets: mixedConfigValue,
        ucs2Units: mixedConfigValue,
        replyDeadlineMs: mixedConfigValue,
        sessionLifetimeMs: mixedConfigValue,
      },
      { requiredKeys: [], noNullPrototype: true },
    ),
    fc.constantFrom(...CONFIG_KEYS),
    invalidConfigValue,
  )
  .map(
    ([base, forcedKey, forcedValue]): ProtocolConfigOverrides => ({
      ...base,
      [forcedKey]: forcedValue,
    }),
  );

/**
 * The first key, in the fixed order `gsm7Septets`, `ucs2Units`,
 * `replyDeadlineMs`, `sessionLifetimeMs`, whose value is present and not a
 * positive integer, or `undefined` when there is none. A key that is absent or
 * set to `undefined` counts as not present. Validity is
 * `Number.isInteger(v) && v > 0`, so `-0`, `NaN` and the infinities are
 * invalid. This is the oracle for Property 29 and does not call `resolveConfig`.
 */
export function firstInvalidConfigKey(overrides: ProtocolConfigOverrides): ConfigKey | undefined {
  for (const key of CONFIG_KEYS) {
    const value: unknown = overrides[key];
    if (value === undefined) continue;
    if (typeof value !== "number" || !Number.isInteger(value) || !(value > 0)) return key;
  }
  return undefined;
}
