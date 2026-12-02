# Design Document

## Overview

`@ghost-callers/protocol` (folder `packages/protocol`) is the base layer of Ghost Callers. It defines the Africa's Talking USSD callback data types and the pure functions every other package uses to read and write that format: decoding and encoding the form POST request, parsing and serializing the `*`-joined `text` field, parsing and formatting the `CON`/`END` reply, validating a whole HTTP reply, measuring a screen against the GSM-7 septet and UCS-2 code-unit ceilings, resolving configuration limits and timings, and classifying the `0`/`00` back and exit conventions.

Three facts shape every decision in this design:

1. **No workspace dependencies, no runtime dependencies, no Node APIs, no I/O, no timers.** Haunted Bank's browser-safe engine, the simulated phone, the evidence package and the web app all import this package, including in the browser bundle. The only non-ECMAScript global the source may touch is the WHATWG `URLSearchParams` class, which exists in Node and the browser alike.
2. **Every parsing or validating function returns a `Result` value instead of throwing.** A broken USSD service under test produces an error value the simulator records as a measurement, and the run keeps going. Functions are total: for every input of the declared type they return a value. Error messages name only the failing field, index or check, never an input value (Requirement 19).
3. **The steering file `.kiro/steering/ussd-protocol.md` is authoritative** where it and the requirements differ. The requirement-introduction decisions (form feed costs 2 septets, UCS-2 is measured in UTF-16 code units, only 2xx is accepted, empty screen text is valid, the back detector errs toward finding a way back) are treated as accepted.

This design is scoped to Requirements 1–19. It does not build menu screens, rewrite text to be GSM-7 safe, model the network or timing of a session, mint evidence ids, implement the synthetic-MSISDN checker, or perform HTTP transport.

### Technology choices

- TypeScript, ESM only, `NodeNext` module resolution, so every relative import carries a `.js` extension (`import { ok } from "./result.js"`). `strict`, `noUncheckedIndexedAccess`, `verbatimModuleSyntax`, `isolatedModules` are all on, inherited from `tsconfig.base.json`.
- Vitest `5.1.2` for tests and fast-check `4.11.0` for property-based tests, both taken from the root devDependencies. No per-package test tooling.
- No new external runtime dependency is introduced.

### fast-check 4 API notes (installed: 4.11.0)

fast-check 4 removed several string helpers used in earlier drafts. Verified on the installed version:

- `fc.fullUnicodeString`, `fc.string16bits`, `fc.unicodeString`, `fc.stringOf` and `fc.char` are all `undefined`.
- The current string arbitrary is `fc.string(constraints)`. `fc.string({ unit: "binary" })` produces strings that include astral (beyond-BMP) code points but **no lone surrogates** (verified by sampling 2000 cases: 1747 contained an astral code point, 0 contained a lone surrogate). It is the replacement for the old `fullUnicodeString` wherever astral coverage is wanted without lone surrogates.
- To cover lone surrogates, a dedicated generator interleaves single surrogate code units built with `fc.integer({ min: 0xd800, max: 0xdfff }).map((u) => String.fromCharCode(u))` into other text. No built-in arbitrary emits lone surrogates on its own in fast-check 4.
- `fc.string({ unit: fc.constantFrom(...chars) })` builds strings sampled from a fixed character pool, used for the GSM-7 basic and extension generators.

The design uses only fast-check 4 APIs: `fc.string`, `fc.constantFrom`, `fc.integer`, `fc.nat`, `fc.record`, `fc.array`, `fc.uniqueArray`, `fc.oneof`, `fc.tuple`, `fc.constant`, `fc.boolean`, `fc.option`, `fc.double`.

## Architecture

The package is a set of small single-concern modules under `packages/protocol/src/`, each with a test beside it. `src/index.ts` is the only public entry; it re-exports the public surface of every module. Shared fast-check generators live under `src/testing/` and are never re-exported from `index.ts`.

```
packages/protocol/
  package.json            # name @ghost-callers/protocol, type module, exports (source -> dist), scripts
  tsconfig.json           # extends ../../tsconfig.base.json, include ["src"], noEmit true (used by typecheck)
  tsconfig.build.json     # extends ./tsconfig.json, noEmit false, rootDir src, outDir dist, excludes tests + testing, customConditions []
  src/
    index.ts              # public entry: re-exports the surface below (never re-exports testing/)
    result.ts             # Result<T,E>, ErrorValue, ok / err / errorValue helpers
    gsm7.ts               # GSM 03.38 basic + extension sets, membership checks, isGsm7Text
    request.ts            # UssdRequest type, decodeRequest, encodeRequest (Request_Codec)
    text.ts               # parseText, serializeText (Text_Codec)
    reply.ts              # UssdReply type, parseReply, formatReply (Reply_Codec)
    http.ts               # HttpReply type, validateResponse (Response_Validator)
    screen.ts             # ScreenLimits, DEFAULT_SCREEN_LIMITS, ScreenMeasurement, measureScreen, measureReply
    config.ts             # ProtocolConfig, defaults + metadata, resolveConfig (Config_Resolver)
    timing.ts             # checkReplyDeadline, checkSessionLifetime (Timing_Check)
    back.ts               # classifyInput, detectWayBack (Back_Detector)
    testing/
      generators.ts       # shared fast-check arbitraries (TEST-ONLY; never imported by Source_Modules)
    result.test.ts
    gsm7.test.ts
    request.test.ts
    text.test.ts
    reply.test.ts
    http.test.ts
    screen.test.ts
    config.test.ts
    timing.test.ts
    back.test.ts
    purity.test.ts        # scans every Source_Module for forbidden specifiers and globals
```

Root-level files this package depends on (defined once for the whole workspace):

- `tsconfig.base.json` gains `"customConditions": ["@ghost-callers/source"]` so `tsc` and editors resolve workspace packages to their TypeScript source without a build. (Valid with NodeNext and Bundler resolution on TypeScript 5.9.3.)
- A new root `vitest.config.ts` adds the `@ghost-callers/source` condition ahead of Vite's default resolve conditions (see Build and resolution model).

### Dependency direction

`result.ts` and `gsm7.ts` are leaves. Everything flows inward toward them; there are no cycles and no import reaches outside `packages/protocol/src`. `DEFAULT_SCREEN_LIMITS` is defined once in `screen.ts`; `config.ts` imports it and spreads it into `DEFAULT_PROTOCOL_CONFIG`, so the default screen ceilings live in exactly one place (Requirements 14.6, 14.7).

```mermaid
graph TD
  index[index.ts]
  result[result.ts]
  gsm7[gsm7.ts]
  text[text.ts]
  request[request.ts]
  reply[reply.ts]
  http[http.ts]
  screen[screen.ts]
  config[config.ts]
  timing[timing.ts]
  back[back.ts]

  text --> result
  request --> result
  reply --> result
  http --> result
  http --> reply
  screen --> gsm7
  screen --> reply
  config --> result
  config --> screen
  timing --> result
  timing --> config

  index --> result
  index --> gsm7
  index --> text
  index --> request
  index --> reply
  index --> http
  index --> screen
  index --> config
  index --> timing
  index --> back
```

`back.ts` depends on nothing: `classifyInput` and `detectWayBack` are total functions that always return a value, so they need no `Result`. `src/testing/generators.ts` imports from the Source_Modules (for types and the GSM-7 tables) but no Source_Module imports it (Requirements 2.1, 2.7, 2.12, 2.13).

### Purity and browser safety as an architectural rule

- Source modules (every file under `src/` except `*.test.ts` and `src/testing/**`) import only other modules inside `packages/protocol/src`, and never import `*.test.ts` files or anything under `src/testing/` (Requirements 2.1, 2.12).
- The only permitted non-built-in global is `URLSearchParams`, used solely inside `request.ts` (Requirement 2.2). No module references `Date`, `Math.random`, `setTimeout`, `setInterval`, `fetch`, `process`, `Buffer`, or any other ambient capability (Requirement 2.3).
- Because results are computed only from arguments, every public function is deterministic (Requirement 2.4) and the determinism property test is a direct check of this rule.
- The package manifest carries zero `dependencies` and zero `workspace:` references (Requirement 1.6), which is what keeps the browser bundle free of Node and Hono code.
- These rules are enforced at test time by `purity.test.ts` (see Testing Strategy), not by the typechecker.

### Build and resolution model

The package has two tsconfigs and a source export condition so that a fresh clone typechecks and tests with no build, while Node loads built output.

- **`packages/protocol/tsconfig.json`** extends `../../tsconfig.base.json`, sets `"include": ["src"]` and `"noEmit": true`, and sets no `rootDir`/`outDir`. The `"typecheck": "tsc --noEmit"` script uses it, so the test files and `src/testing/**` are typechecked alongside the Source_Modules (Requirements 1.3, 1.4, 1.5).
- **`packages/protocol/tsconfig.build.json`** extends `./tsconfig.json`, sets `"noEmit": false`, `"rootDir": "src"`, `"outDir": "dist"`, `"exclude": ["src/**/*.test.ts", "src/testing/**"]`, and `"customConditions": []`. The `"build": "tsc -p tsconfig.build.json"` script uses it, so the build emits only the non-test Source_Modules into `dist/`, and with the source condition cleared a dependent package's build consumes this package's built `dist` declarations instead of pulling its TypeScript source into the program (Requirements 1.16, 1.17, 1.18, 1.19). `pnpm -r build` runs packages in dependency order.
- **`packages/protocol/package.json` `exports`** lists conditions in this exact order:

  ```jsonc
  {
    "exports": {
      ".": {
        "@ghost-callers/source": "./src/index.ts",
        "types": "./dist/index.d.ts",
        "default": "./dist/index.js"
      }
    }
  }
  ```

  A resolver that sets the `@ghost-callers/source` condition gets the TypeScript source; a TypeScript consumer that does not set it gets the `dist` `.d.ts`; Node at runtime (which sets no custom condition) gets `dist/index.js` (Requirements 1.10, 1.14).
- **Root `tsconfig.base.json`** sets `"customConditions": ["@ghost-callers/source"]`, so `pnpm typecheck` and editors resolve `@ghost-callers/protocol` to `src/index.ts` with no build (Requirement 1.11).
- **Root `vitest.config.ts`** (using `defineConfig` from `vitest/config`) puts the source condition ahead of Vite's defaults for both client and SSR resolution and keeps default test discovery:

  ```ts
  import { defaultClientConditions, defaultServerConditions } from "vite";
  import { defineConfig } from "vitest/config";

  export default defineConfig({
    resolve: { conditions: ["@ghost-callers/source", ...defaultClientConditions] },
    ssr: { resolve: { conditions: ["@ghost-callers/source", ...defaultServerConditions] } },
  });
  ```

  On the installed toolchain, `defaultClientConditions` is `["module","browser","development|production"]` and `defaultServerConditions` is `["module","node","development|production"]` (both verified). This config adds the condition without changing discovery; the root `test` script already passes `--passWithNoTests` (Requirements 1.12, 1.13).

  **Verified against Vitest 5.1.2:** test files are resolved through Vitest's server/SSR module runner, so `ssr.resolve.conditions` is the entry that actually makes `@ghost-callers/protocol` resolve to `src/index.ts` in tests. A config that set only `resolve.conditions` did **not** resolve the source; adding `ssr.resolve.conditions` did. Both keys are set above for forward compatibility, but the implementer must confirm the SSR key still takes effect on the Vitest version in use and adjust if a future version changes the key.

- **Node at runtime** sets no condition and loads `dist/`. Do not pass `--conditions` to Node in the CLI, MCP server or bank server.

**Resolution verification (offline, no secrets).** With `packages/protocol/dist/` absent: `pnpm typecheck` and `pnpm vitest run packages/protocol` both complete with zero module-resolution errors, which only happens if `@ghost-callers/protocol` resolves to `src/index.ts` (Requirement 1.15). For Node, package self-reference works: importing `@ghost-callers/protocol` from inside the package resolves to `dist/index.js` with no flag and to `src/index.ts` under `node --conditions=@ghost-callers/source`, checked with `import.meta.resolve`. These exact checks were run during design on the installed toolchain (tsc `--traceResolution` reported the source path; Node reported the `dist` path by default and the `src` path with the condition). If a tool ever lacks self-reference support, substitute an equivalent in-package resolution check (`node --conditions=... import.meta.resolve`, or `tsc --traceResolution`); keep it simple and offline.

## Components and Interfaces

All signatures below are the intended public surface re-exported from `src/index.ts`. Type-only symbols are exported with `export type` to satisfy `verbatimModuleSyntax`.

### `result.ts` — Result and error model

```ts
export interface ErrorValue<Code extends string = string> {
  readonly code: Code;
  readonly message: string;
  /** Present on field-scoped errors (e.g. missing_field, empty_field, invalid_config). */
  readonly field?: string;
  /** Present on index-scoped errors (e.g. input_contains_delimiter). */
  readonly index?: number;
}

export type Result<T, E = ErrorValue> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });

export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

export const errorValue = <Code extends string>(
  code: Code,
  message: string,
  extra?: { readonly field?: string; readonly index?: number },
): ErrorValue<Code> => ({ code, message, ...extra });
```

`ok` and `err` return `Result<T, never>` / `Result<never, E>`, which are assignable to any wider `Result<T, E>`. Each function below pins its own error-code union so callers get an exhaustive, discriminable set of failures. Every `message` is built from fixed text plus at most a field name, an input index, or a check name — never an input value (Requirement 19).

### `gsm7.ts` — GSM 03.38 character sets

```ts
export const GSM7_BASIC_SET: ReadonlySet<number>;      // 127 code points, excludes ESC 0x1B
export const GSM7_EXTENSION_SET: ReadonlySet<number>;  // 10 code points reached via ESC

export function isGsm7BasicCodePoint(codePoint: number): boolean;
export function isGsm7ExtensionCodePoint(codePoint: number): boolean;
export function isGsm7Text(text: string): boolean;
```

The sets are built from explicit character-table string literals so the data is auditable against the standard (see Data Models). `isGsm7Text` iterates the string by code point and returns `true` only when every code point is in the basic or extension set; the empty string is GSM7_Text (Requirements 10.8, 13.1).

### `request.ts` — Request_Codec

```ts
export interface UssdRequest {
  readonly sessionId: string;
  readonly serviceCode: string;
  readonly phoneNumber: string;
  readonly networkCode: string;
  readonly text: string;
}

export type RequestDecodeErrorCode =
  | "missing_field"
  | "duplicate_field"
  | "empty_field"
  | "invalid_service_code"
  | "invalid_phone_number";

export function decodeRequest(
  body: string,
): Result<UssdRequest, ErrorValue<RequestDecodeErrorCode>>;

export function encodeRequest(request: UssdRequest): string;
```

`decodeRequest` parses the body with `new URLSearchParams(body)` (which applies the `application/x-www-form-urlencoded` rules: `+` becomes a space, percent-encoded UTF-8 bytes become characters). It inspects the five fields in the fixed order `sessionId`, `serviceCode`, `phoneNumber`, `networkCode`, `text` and returns the first field's failure (Requirement 3.11). Extra form fields are ignored (Requirement 3.5). `encodeRequest` appends the five fields to a `URLSearchParams` in the same fixed order and returns `toString()`, so each field appears exactly once in order (Requirement 4.1).

**Lone surrogates.** `URLSearchParams` (and a UTF-8 HTTP body) cannot carry a lone surrogate: it replaces each lone surrogate with U+FFFD. Verified on the installed Node — the `text` value `a\uD800b` round-trips as `a\uFFFDb`. So `encodeRequest` emits `%EF%BF%BD` for each lone surrogate (Requirement 4.4), and the round-trip for values that contain lone surrogates is "identity up to U+FFFD replacement" (Requirement 4.5), covered by a separate property.

### `text.ts` — Text_Codec

```ts
export function parseText(text: string): readonly string[];

export type TextSerializeErrorCode = "input_contains_delimiter";

export function serializeText(
  inputs: readonly string[],
): Result<string, ErrorValue<TextSerializeErrorCode>>;
```

`parseText` returns `[]` for the empty string and `text.split("*")` otherwise, so `"1*2*5000"` gives `["1","2","5000"]` and `"1**2"` gives `["1","","2"]` (Requirements 5.1, 5.2). It always succeeds, so it returns a plain array rather than a `Result`. `serializeText` returns the inputs joined with `*`, or an `input_contains_delimiter` error carrying the index of the first input that contains a `*` (Requirements 6.1, 6.2).

### `reply.ts` — Reply_Codec

```ts
export type ReplyKind = "CON" | "END";

export interface UssdReply {
  readonly kind: ReplyKind;
  readonly screenText: string;
}

export type ReplyParseErrorCode = "empty_body" | "missing_space" | "invalid_prefix";

export function parseReply(body: string): Result<UssdReply, ErrorValue<ReplyParseErrorCode>>;

export function formatReply(reply: UssdReply): string;
```

`parseReply` is strict: it returns an ok result exactly when the body begins with `CON ` or `END ` (Requirement 7.8). `formatReply` returns `kind + " " + screenText`. The two round-trip in both directions (Requirements 8.2, 8.3).

### `http.ts` — Response_Validator

```ts
export interface HttpReply {
  readonly status: number;
  readonly contentType: string | null;
  readonly body: string;
}

export type ResponseValidationErrorCode =
  | "server_error"
  | "unexpected_status"
  | "wrong_content_type"
  | ReplyParseErrorCode;

export function validateResponse(
  reply: HttpReply,
): Result<UssdReply, ErrorValue<ResponseValidationErrorCode>>;
```

`validateResponse` runs three checks in the order status, content type, body, and reports the first failure (Requirement 9.8). When the body check runs, it delegates to `parseReply` and returns the same error code on failure (Requirement 9.7). The reply-parse codes are folded into the union so the full failure set stays exhaustive.

### `screen.ts` — Screen_Meter

```ts
export type Encoding = "gsm7" | "ucs2";

export interface ScreenLimits {
  readonly gsm7Septets: number;
  readonly ucs2Units: number;
}

export const DEFAULT_SCREEN_LIMITS: ScreenLimits; // { gsm7Septets: 182, ucs2Units: 80 } — the single source of these defaults

export interface ScreenMeasurement {
  readonly encoding: Encoding;
  readonly length: number;             // septets for gsm7, UTF-16 code units for ucs2
  readonly limit: number;              // the applicable limit for this encoding
  readonly overLimit: boolean;         // length > limit
  readonly nonGsm7: readonly string[]; // distinct non-GSM-7 code points, first-occurrence order
}

export function measureScreen(text: string, limits?: ScreenLimits): ScreenMeasurement;
export function measureReply(reply: UssdReply, limits?: ScreenLimits): ScreenMeasurement;
```

`measureScreen` chooses the encoding, computes the length, lists the offending code points, picks the applicable limit for the encoding, and sets the over-limit flag (Requirements 10–13). `measureReply` measures only the reply's `screenText`, never the `CON `/`END ` prefix (Requirement 10.5). When no limits are supplied, `DEFAULT_SCREEN_LIMITS` is used (Requirement 12.6).

### `config.ts` — Protocol_Config and Config_Resolver

```ts
export interface ProtocolConfig extends ScreenLimits {
  readonly gsm7Septets: number;
  readonly ucs2Units: number;
  readonly replyDeadlineMs: number;
  readonly sessionLifetimeMs: number;
}

export const DEFAULT_PROTOCOL_CONFIG: ProtocolConfig;
// spreads DEFAULT_SCREEN_LIMITS then adds { replyDeadlineMs: 10000, sessionLifetimeMs: 180000 }

export interface ProtocolConfigMetadata {
  /** Config fields whose default is an assumption, not a protocol fact. */
  readonly assumptions: readonly (keyof ProtocolConfig)[];
}

export const PROTOCOL_CONFIG_METADATA: ProtocolConfigMetadata;
// { assumptions: ["sessionLifetimeMs"] }

export type ProtocolConfigOverrides = Partial<ProtocolConfig>;

export type ConfigErrorCode = "invalid_config";

export function resolveConfig(
  overrides?: ProtocolConfigOverrides,
): Result<ProtocolConfig, ErrorValue<ConfigErrorCode>>;
```

`ProtocolConfig` extends `ScreenLimits`, so a resolved config is accepted anywhere `ScreenLimits` is required. `DEFAULT_PROTOCOL_CONFIG` spreads `DEFAULT_SCREEN_LIMITS` (imported from `screen.ts`) so the two defaults always hold equal screen ceilings (Requirements 14.6, 14.7). `resolveConfig` validates the supplied overrides in the fixed order `gsm7Septets`, `ucs2Units`, `replyDeadlineMs`, `sessionLifetimeMs`, returns an `invalid_config` error naming the first field whose value is not a positive integer (Requirements 14.4, 14.8), and otherwise merges each override over the defaults (Requirement 14.3). `PROTOCOL_CONFIG_METADATA.assumptions` names `sessionLifetimeMs` so every surface that displays the value can label it an assumption (Requirement 14.2).

### `timing.ts` — Timing_Check

```ts
export interface ReplyDeadlineResult {
  readonly late: boolean;
}

export interface SessionLifetimeResult {
  readonly expired: boolean;
}

export type TimingErrorCode = "invalid_duration";

export function checkReplyDeadline(
  durationMs: number,
  config: ProtocolConfig,
): Result<ReplyDeadlineResult, ErrorValue<TimingErrorCode>>;

export function checkSessionLifetime(
  elapsedMs: number,
  config: ProtocolConfig,
): Result<SessionLifetimeResult, ErrorValue<TimingErrorCode>>;
```

Both functions reject a duration that is negative, infinite or NaN with `invalid_duration` (Requirement 15.3), then compare with strict greater-than against the matching config field. A reply of exactly `replyDeadlineMs` is on time; a session of exactly `sessionLifetimeMs` is alive (Requirements 15.1, 15.2, 15.4).

### `back.ts` — Back_Detector

```ts
export type InputClass = "back" | "exit" | "none";

export function classifyInput(input: string): InputClass;

export interface WayBack {
  readonly back: boolean;          // the screen offers the key "0"
  readonly exit: boolean;          // the screen offers the key "00"
  readonly offersWayBack: boolean; // back || exit
}

export function detectWayBack(screenText: string): WayBack;
```

`classifyInput` is an exact match: `"0"` is `back`, `"00"` is `exit`, everything else (including `""`, `" 0"`, `"0 "`, `"000"`, `"01"`) is `none` (Requirement 16). `detectWayBack` scans a screen for Way_Back_Keys and reports whether `0` and `00` are offered; it errs toward finding a way back, so it only reports "no way back" when neither key is present (Requirement 17).

## Data Models

### Result and error values

A `Result<T, E>` is a discriminated union on `ok`. Success carries `value: T`; failure carries `error: E`, where `E` is an `ErrorValue<Code>` holding a machine-readable `code`, a human-readable `message`, and optionally a `field` name or an `index`. No error value carries a stack trace, a cause, or any environment data, and no `message` contains an input value, so error values are safe to serialize into committed run JSON (Requirement 19).

The complete error-code set across the package:

| Function | Codes |
|---|---|
| `decodeRequest` | `missing_field`, `duplicate_field`, `empty_field`, `invalid_service_code`, `invalid_phone_number` |
| `serializeText` | `input_contains_delimiter` |
| `parseReply` | `empty_body`, `missing_space`, `invalid_prefix` |
| `validateResponse` | `server_error`, `unexpected_status`, `wrong_content_type`, plus the `parseReply` codes |
| `resolveConfig` | `invalid_config` |
| `checkReplyDeadline`, `checkSessionLifetime` | `invalid_duration` |

### `UssdRequest`

The five Africa's Talking callback fields, all strings, named exactly as the gateway sends them (Requirement 3.1). `text` is the full input history joined with `*`, empty on the first request of a session.

**Service_Code** is validated with `^\*\d+(?:\*\d+)*#$`: a `*`, one or more groups of ASCII digits separated by `*`, then `#` (for example `*919#`, `*384*1234#`).

**E164_Number** is validated with `^\+[1-9]\d{7,14}$`: a `+`, a leading digit 1–9, and 8–15 digits total (for example `+2348000000001`). Fixtures and generators only ever use the synthetic range `+2348000000001`–`+2348000000099`, but the validator accepts the full E.164 shape because it validates the protocol, not the synthetic-data policy.

### `UssdReply`

`{ kind: "CON" | "END"; screenText: string }`. `screenText` is the body after the four-character prefix, kept byte-for-byte including any trailing or embedded `\n`. Empty `screenText` is a valid reply; length is measured separately and is not a format rule.

### `HttpReply`

`{ status: number; contentType: string | null; body: string }`. A plain description of an HTTP response that holds no network object. `status` is typed `number` so the validator can be tested against non-integer and `NaN` values; `contentType` is nullable to model a missing `Content-Type` header.

**Media_Type** is derived from `contentType` by taking the substring before the first `;`, trimming surrounding spaces, and lowercasing, then compared with `text/plain` (Requirement 9.3).

### GSM 03.38 character tables

These tables were checked against 3GPP TS 23.038 and are correct; they are preserved verbatim from the prior design.

The basic set is the 127 characters of the GSM 7-bit default alphabet (positions 0x00–0x7F excluding the escape code 0x1B), including LF (`\n`) and CR (`\r`). It is built from an explicit string literal:

```ts
const GSM7_BASIC_CHARS =
  "@\u00a3$\u00a5\u00e8\u00e9\u00f9\u00ec\u00f2\u00c7\n\u00d8\u00f8\r\u00c5\u00e5" +
  "\u0394_\u03a6\u0393\u039b\u03a9\u03a0\u03a8\u03a3\u0398\u039e" +      // 0x10..0x1A (0x1B ESC omitted)
  "\u00c6\u00e6\u00df\u00c9 !\"#\u00a4%&'()*+,-./0123456789:;<=>?" +     // 0x1C..0x3F
  "\u00a1ABCDEFGHIJKLMNOPQRSTUVWXYZ\u00c4\u00d6\u00d1\u00dc\u00a7" +     // 0x40..0x5F
  "\u00bfabcdefghijklmnopqrstuvwxyz\u00e4\u00f6\u00f1\u00fc\u00e0";      // 0x60..0x7F

const GSM7_EXTENSION_CHARS = "\f^{}\\[~]|\u20ac"; // FF, ^, {, }, \, [, ~, ], |, €
```

Both tables become `ReadonlySet<number>` of code points via `Array.from(str, (ch) => ch.codePointAt(0) ?? -1)`, which iterates by code point and never performs an unchecked index access. The extension set has exactly the ten characters the steering file and requirements name, with form feed `U+000C` costing 2 septets alongside the nine symbols `^ { } \ [ ~ ] | €` (Requirement 10.3, accepted introduction decision). The characters `^ { } \ [ ] ~ |` are deliberately only in the extension set, never the basic set. ESC `U+001B` and the backtick `U+0060` belong to neither set (Requirement 10.11); LF `U+000A` and CR `U+000D` belong to the basic set (Requirement 10.12).

Because the GSM-7/UCS-2 agreement property (Property 21) reads these same tables as the meter, a wrong table entry would not make that property fail — both sides would agree on the wrong answer. Only the table-pinning unit test (exact sizes 127/10, disjointness, and the specific ESC/backtick/LF/CR classifications) catches a corrupted table entry (Requirements 10.9–10.12).

### `Number_Token` and `Way_Back_Key`

A **Number_Token** is a maximal run matching `\d+(?:[.,]\d+)*` — ASCII digits, where a single `.` or `,` joins the run only when a digit sits directly on both sides. So `0`, `00`, `0.00` and `5,000` are each single tokens, and the `.` in `10. Help` or the trailing `.` in `0.` does not join.

A **Way_Back_Key** is a Number_Token equal to `0` or `00` whose directly preceding code point and directly following code point are not Unicode letters (`\p{L}`), with the start and end of the text counting as non-letters. `detectWayBack` reports `back` if a `0` key is present and `exit` if a `00` key is present. This is why `Code A0B` (the `0` is flanked by letters) and `NGN 0.00` (the token is `0.00`, not `0`) report no way back, while `1. Send\n0. Back` and `00:Main menu` report a way back (Requirements 17.4, 17.5).

### `ScreenMeasurement`, `ScreenLimits`, `ProtocolConfig`

`ScreenLimits` holds the two ceilings (`gsm7Septets` default 182, `ucs2Units` default 80), defined once as `DEFAULT_SCREEN_LIMITS` in `screen.ts`. `ProtocolConfig` extends it with `replyDeadlineMs` (default 10000) and `sessionLifetimeMs` (default 180000); `DEFAULT_PROTOCOL_CONFIG` spreads `DEFAULT_SCREEN_LIMITS` so the ceilings are never duplicated. A `ScreenMeasurement` records the chosen `encoding`, the `length` in that encoding's unit, the applicable `limit`, the `overLimit` flag, and the distinct `nonGsm7` code points found (empty for GSM-7 text).

### `Echo_Marker` (test concept)

An Echo_Marker is a distinctive value a test plants in an input to detect input echo in an error message: a string of at least 8 characters, or a number whose JavaScript string form has at least 8 characters, that appears in no field name, error code or fixed message text of the package (for example `QX7ECHOMARK`, `-98765432`). The no-echo property plants markers in inputs and asserts the resulting error message contains zero occurrences of the marker (Requirement 19.3).

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system — essentially, a formal statement about what the system should do. Properties serve as the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

Each property below is universally quantified and is implemented by a single fast-check property test that runs at least 100 generated cases (Requirement 18.1). Example-based and edge-case criteria from the prework (anchors such as `NGN 5,000`, `{PIN}`, `₦5,000`, `Hi 👋`, `Sent…`, the smart-punctuation characters, the table-pinning sizes/classifications, the first-failing-field precedence, and the boundary cases at 182/183 septets and 10000 ms) are covered by unit tests, not listed here.

### Property 1: Public functions are deterministic

*For all* public functions and all arguments of their declared parameter types, calling the function twice with the same arguments returns deep-equal results.

**Validates: Requirements 2.4**

### Property 2: Public functions are total

*For all* public functions other than `decodeRequest`, `parseReply` and `validateResponse` (which have their own dedicated never-throws properties below), and all arguments of their declared parameter types — including adversarial strings, lone surrogates, astral code points, `NaN`, and non-integer numbers — the function returns a value without throwing. Functions that return a `Result` always return either an ok value or an error whose code is drawn from that function's documented code set.

**Validates: Requirements 2.5**

### Property 3: `decodeRequest` never throws

*For all* strings used as the form body — including strings with lone surrogates and astral code points — `decodeRequest` returns a `Result` without throwing, and any error code is one of its documented codes.

**Validates: Requirements 3.12**

### Property 4: `parseReply` never throws

*For all* strings used as the reply body — including strings with lone surrogates and astral code points — `parseReply` returns a `Result` without throwing, and any error code is one of `empty_body`, `missing_space`, `invalid_prefix`.

**Validates: Requirements 7.7**

### Property 5: `validateResponse` never throws

*For all* `HttpReply` values — including `status` values that are non-integers, out of range, `±Infinity` or `NaN`, any `contentType` string or null, and bodies with lone surrogates and astral code points — `validateResponse` returns a `Result` without throwing, and any error code is one of its documented codes.

**Validates: Requirements 9.9**

### Property 6: Request encode/decode round-trip (well-formed)

*For all* valid `UssdRequest` values whose field values are Well_Formed_Text (no lone surrogates) — including `sessionId`, `networkCode` and `text` values that contain `&`, `=`, `+`, `%`, spaces and non-ASCII characters, and bodies that also carry arbitrary extra form fields — decoding the encoded form body returns an ok result deep-equal to the original request.

**Validates: Requirements 3.2, 3.3, 3.5, 4.1, 4.2, 4.3**

### Property 7: Request round-trip replaces lone surrogates with U+FFFD

*For all* valid `UssdRequest` values whose `sessionId`, `networkCode` or `text` may contain lone surrogates, decoding the encoded form body returns an ok result deep-equal to the original request with each lone surrogate in those fields replaced by U+FFFD.

**Validates: Requirements 4.4, 4.5**

### Property 8: Decode classifies a single corruption

*For all* valid requests and each corruption kind, corrupting exactly one field of the encoded body yields the matching error: dropping a field gives `missing_field` naming it; duplicating a field gives `duplicate_field` naming it; emptying `sessionId` or `networkCode` gives `empty_field` naming it; replacing `serviceCode` with a non-Service_Code gives `invalid_service_code`; replacing `phoneNumber` with a non-E164 value gives `invalid_phone_number`.

**Validates: Requirements 3.6, 3.7, 3.8, 3.9, 3.10**

### Property 9: Text parse count invariant

*For all* non-empty text fields, the number of parsed inputs equals the number of `*` characters plus one.

**Validates: Requirements 5.3**

### Property 10: Text parse delimiter invariant

*For all* text fields, every parsed input contains zero `*` characters.

**Validates: Requirements 5.4**

### Property 11: Text round-trip from text

*For all* strings `t`, serializing the result of parsing `t` returns an ok result equal to `t`.

**Validates: Requirements 6.3**

### Property 12: Text round-trip from inputs

*For all* lists of non-empty inputs that each contain zero `*` characters, parsing the serialized text field returns a list equal to the original list.

**Validates: Requirements 6.4**

### Property 13: Serialize rejects a delimiter

*For all* input lists in which at least one input contains a `*`, `serializeText` returns an `input_contains_delimiter` error whose index is that of the first offending input.

**Validates: Requirements 6.2**

### Property 14: Reply parsing is strict

*For all* strings `b`, `parseReply(b)` returns an ok result exactly when `b` begins with `CON ` or `END `, and the parsed `screenText` is the remainder of `b` unchanged.

**Validates: Requirements 7.2, 7.3, 7.8**

### Property 15: Reply error codes are classified

*For all* strings `b` that do not begin with `CON ` or `END `, `parseReply` returns an error whose code is `empty_body` when `b` is empty, `missing_space` when `b` begins with `CON` or `END` but the fourth character is absent or is not a U+0020 space, and `invalid_prefix` otherwise.

**Validates: Requirements 7.4, 7.5, 7.6**

### Property 16: Reply round-trip from reply

*For all* `UssdReply` values with any `screenText` (including empty and screen text that begins with `\n`), parsing the formatted body returns an ok result deep-equal to the original reply.

**Validates: Requirements 8.1, 8.2**

### Property 17: Reply round-trip from body

*For all* strings `b` that `parseReply` accepts, formatting the parsed reply returns `b`.

**Validates: Requirements 8.3**

### Property 18: Response validation is strict

*For all* `HttpReply` values, `validateResponse` returns an ok result holding the parsed reply exactly when the status is an integer from 200 to 299, the media type of the content type is `text/plain`, and the body begins with `CON ` or `END `.

**Validates: Requirements 9.2, 9.10**

### Property 19: Response validation classifies the first failing check

*For all* `HttpReply` values, `validateResponse` reports the first failing check in the order status, content type, body: an integer status from 500 to 599 gives `server_error`; any other status that is not an integer from 200 to 299 gives `unexpected_status`; a passing status with a null or non-`text/plain` media type gives `wrong_content_type`.

**Validates: Requirements 9.4, 9.5, 9.6, 9.8**

### Property 20: Response validation delegates body errors

*For all* bodies, when the status is an integer from 200 to 299 and the media type is `text/plain`, `validateResponse` returns the same error code that `parseReply` returns for that body (and an ok result when `parseReply` accepts it).

**Validates: Requirements 9.7**

### Property 21: GSM-7 / UCS-2 agreement

*For all* strings `s`, the meter reports encoding `gsm7` exactly when every code point of `s` belongs to the GSM-7 basic or extension set (equivalently, `isGsm7Text(s)` is true), and `ucs2` otherwise.

**Validates: Requirements 10.1, 11.1, 13.1**

### Property 22: Septet model

*For all* GSM-7 text `s`, the reported length equals the number of basic-set characters plus twice the number of extension-set characters, which lies between the code-point count of `s` and twice that count.

**Validates: Requirements 10.1, 10.2, 10.3, 13.2**

### Property 23: UCS-2 length

*For all* UCS-2 text `s`, the reported length equals the UTF-16 code-unit count of `s`.

**Validates: Requirements 11.1, 13.3**

### Property 24: Septet additivity

*For all* GSM-7 text `a` and `b`, the length reported for `a` followed by `b` equals the sum of the lengths reported for `a` and `b`.

**Validates: Requirements 13.4**

### Property 25: One-character UCS-2 fallback

*For all* GSM-7 text `a` and any single code point `c` outside both GSM-7 sets (including astral code points and lone surrogates), the meter reports encoding `ucs2` for `a` followed by `c`, with a length equal to the UTF-16 length of `a` plus the UTF-16 length of `c`.

**Validates: Requirements 13.5**

### Property 26: Non-GSM-7 code points are listed in order

*For all* strings `s`, the meter's `nonGsm7` list is exactly the distinct code points of `s` that lie outside both GSM-7 sets, in order of first occurrence, and is empty when `s` is GSM-7 text.

**Validates: Requirements 11.2, 11.3**

### Property 27: Over-limit flag tracks the applicable limit

*For all* strings `s` and all valid screen limits, the meter's applicable limit is `gsm7Septets` when the encoding is `gsm7` and `ucs2Units` when the encoding is `ucs2`, and the over-limit flag is true exactly when the reported length is greater than that applicable limit.

**Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 13.6**

### Property 28: Config override merge

*For all* partial override sets whose values are positive integers, `resolveConfig` returns a config in which each overridden field equals its override and each other field equals its default.

**Validates: Requirements 14.3**

### Property 29: Config rejects invalid overrides, naming the first in order

*For all* override sets containing at least one value that is not a positive integer (zero, negative, non-integer, or `NaN`), `resolveConfig` returns an `invalid_config` error whose named field is the first invalid field in the order `gsm7Septets`, `ucs2Units`, `replyDeadlineMs`, `sessionLifetimeMs`.

**Validates: Requirements 14.4, 14.8**

### Property 30: Timing boundary comparison

*For all* finite non-negative durations and all configs, `checkReplyDeadline` reports the reply as late exactly when the duration is greater than `replyDeadlineMs`, and `checkSessionLifetime` reports the session as expired exactly when the elapsed time is greater than `sessionLifetimeMs`.

**Validates: Requirements 15.1, 15.2**

### Property 31: Timing rejects invalid durations

*For all* durations that are negative, infinite, or `NaN`, both `checkReplyDeadline` and `checkSessionLifetime` return an `invalid_duration` error.

**Validates: Requirements 15.3**

### Property 32: Input classification is an exact match

*For all* strings, `classifyInput` reports `back` exactly for `"0"`, `exit` exactly for `"00"`, and `none` for every other string.

**Validates: Requirements 16.1, 16.2, 16.3, 16.4**

### Property 33: Way-back added-option

*For all* screen texts `s` and all labels `l` whose first character is a Unicode letter, `detectWayBack` reports a way back (back) for `s` followed by `"\n0. "` and `l`, and a way back (exit) for `s` followed by `"\n00. "` and `l`.

**Validates: Requirements 17.1, 17.2, 17.6**

### Property 34: Way-back requires a zero

*For all* screen texts that contain zero `0` characters, `detectWayBack` reports no way back.

**Validates: Requirements 17.3, 17.7**

### Property 35: Error messages do not echo input

*For all* failing calls to package functions whose arguments carry an Echo_Marker in a form field value, a form body, an input, a reply body, an `HttpReply` status, a content-type value, an override value or a duration, the returned error message contains zero occurrences of the Echo_Marker.

**Validates: Requirements 19.1, 19.2, 19.3**

## Error Handling

The package never throws for inputs of the declared types; every failure is a value.

- **Result discipline.** Parsing and validating functions (`decodeRequest`, `serializeText`, `parseReply`, `validateResponse`, `resolveConfig`, `checkReplyDeadline`, `checkSessionLifetime`) return `Result<T, ErrorValue<Code>>`. Callers discriminate on `ok`. `parseText`, `encodeRequest`, `formatReply`, `measureScreen`, `measureReply`, `classifyInput` and `detectWayBack` are total in the ordinary sense — they always produce their value — so they do not use `Result`.
- **Error values carry no input.** An `ErrorValue` holds a stable `code`, a human-readable `message`, and optionally a `field` or `index`. Each `message` is composed from fixed text naming only the failing field, the failing input index, or the failing check — never a form field value, a form body, an input, a reply body, an `HttpReply` status number, a content-type value, an override value or a duration (Requirement 19.1, 19.2). It also carries no stack trace, no cause chain, and no environment data, so the simulator can store it verbatim in committed run JSON. The no-echo property (Property 35) enforces this across every function by planting an Echo_Marker in the inputs and asserting it never appears in the message; numbers such as a bad status or duration are classified by range or type, never stringified into the message.
- **Documented, exhaustive code sets.** Each function pins a string-literal union of its codes (see Data Models). `validateResponse` folds the `parseReply` codes into its own union so an exhaustive `switch` over the result stays complete, which `noFallthroughCasesInSwitch` and the compiler enforce.
- **First-failure reporting.** `decodeRequest` checks fields in the fixed order `sessionId`, `serviceCode`, `phoneNumber`, `networkCode`, `text` and returns the first field's error (Requirement 3.11). `validateResponse` checks status, then content type, then body, and returns the first failing check (Requirement 9.8). `resolveConfig` checks overrides in the fixed order `gsm7Septets`, `ucs2Units`, `replyDeadlineMs`, `sessionLifetimeMs` and names the first invalid field (Requirement 14.8). These orderings are deterministic and are asserted by the error-classification properties and by targeted precedence examples.
- **Adversarial inputs are inputs, not errors to the caller.** `NaN` and non-integer statuses, lone surrogates, astral code points, empty strings, and durations that are negative/infinite/`NaN` are all handled by returning the documented error value (`unexpected_status`, `ucs2` fallback, `invalid_duration`, and so on). The dedicated never-throws properties (Properties 3, 4, 5) and the general totality property (Property 2) exercise these across every function.
- **`noUncheckedIndexedAccess` safety.** Array and record lookups are narrowed rather than asserted with `!`. Iteration uses `for...of`, `Array.from(str, fn)` and `Array.prototype.entries()` so indexed element types stay defined, including when building the GSM-7 sets and when walking a string by code point.

## Testing Strategy

Tests live beside each module as `<module>.test.ts` and run under Vitest `5.1.2` with fast-check `4.11.0`, both from the root devDependencies (no per-package test tooling). The whole suite is offline and deterministic: pure functions only, no network, no LLM, no filesystem reads of external data, no clock (Requirement 18.2). The one test that touches `node:fs` is the purity test, which reads the package's own source files.

### Dual approach

- **Property tests** implement the 35 correctness properties above, one fast-check property per property, each configured with `numRuns: 100` or more (Requirement 18.1). Each property test carries a comment tag in the form **Feature: ussd-protocol, Property N: {property text}** linking it back to this document. fast-check's default failure output reports the seed and the shrunk counterexample, satisfying replayability (Requirement 18.3).
- **Unit tests** cover the concrete anchors and boundaries the prework classified as EXAMPLE or EDGE_CASE:
  - `parseText("")` is `[]`; `1*2*5000` and `1**2` split as documented.
  - `NGN 5,000` measures 9 GSM-7 septets; `{PIN}` measures 7; `₦5,000` is UCS-2, length 6, non-GSM-7 `["₦"]`; `Hi 👋` is UCS-2, length 5; `measureReply` ignores the `CON `/`END ` prefix.
  - **Smart punctuation (Requirement 11.6):** each of `‘ ’ “ ” … – —`, measured alone or embedded in GSM-7 text, is reported as `ucs2` and appears in `nonGsm7`; the anchor `Sent…` gives `ucs2`, length 5, `nonGsm7` `["…"]`.
  - **Table pinning (Requirements 10.9–10.12):** `GSM7_BASIC_SET` has exactly 127 code points, `GSM7_EXTENSION_SET` exactly 10, the two sets are disjoint, ESC `U+001B` and backtick `U+0060` are in neither, and LF `U+000A` and CR `U+000D` are in the basic set. This is the only test that catches a wrong table entry, since the agreement property reads the same tables as the meter.
  - 182 septets is within the limit while 183 is over (Requirements 12.7, 12.8); `measureScreen` with no limits uses `DEFAULT_SCREEN_LIMITS` (12.6).
  - `DEFAULT_PROTOCOL_CONFIG.gsm7Septets`/`ucs2Units` equal `DEFAULT_SCREEN_LIMITS` (Requirements 14.6, 14.7); `DEFAULT_PROTOCOL_CONFIG` has `replyDeadlineMs` 10000 and `sessionLifetimeMs` 180000 (14.1); `PROTOCOL_CONFIG_METADATA.assumptions` is `["sessionLifetimeMs"]` (14.2).
  - A reply of exactly 10000 ms is on time (Requirement 15.4).
  - `decodeRequest` precedence on a body with two faults (Requirement 3.11); `validateResponse` precedence across simultaneous faults (9.8); the `text/plain; charset=utf-8` and `Text/Plain` media-type cases (9.3).
  - The `detectWayBack` positive and negative anchor screens (`1. Send\n0. Back`, `00:Main menu`, `98.More 0.Back`, `Press 0 to go back`, `NGN 0.00`, `NGN 5,000`, `Acct 0012345678`, `10. Help`, `Code A0B`) (Requirements 17.4, 17.5); `classifyInput` anchors (16.1–16.3).

### Source purity test (`src/purity.test.ts`)

A dedicated test enforces Requirement 2 instead of the typechecker (the earlier claim that `pnpm typecheck` verifies purity is dropped — a typecheck does not detect a forbidden runtime global or a disallowed specifier). The test uses `node:fs` to enumerate every file under `packages/protocol/src/` except `*.test.ts` files and everything under `src/testing/`, and fails — naming the offending file and the specifier or identifier — when a Source_Module:

- has a static import, an export-from, or a dynamic `import()` whose specifier does not start with `./` (Requirement 2.9);
- has any specifier starting with `node:` (Requirement 2.10);
- has a specifier that resolves to a path under `src/testing/` or to a `*.test.ts` file (written as a `.test.js` specifier under NodeNext) (Requirement 2.13);
- uses `process`, `Buffer`, `Date`, `Math.random`, `setTimeout`, `setInterval` or `fetch` as code, ignoring occurrences inside comments and string literals (Requirement 2.11).

**Stripping comments and strings.** The test parses each source file with the TypeScript compiler API (`typescript`, already a root devDependency) rather than a hand-rolled tokenizer: `ts.createSourceFile` gives import/export declaration nodes with their module specifiers (satisfying 2.9, 2.10, 2.13 directly), and an identifier scan over the AST reports uses of the forbidden globals while naturally excluding comment and string-literal text (satisfying 2.11). Using the compiler API keeps the check reliable across template literals, regex literals and nested quotes, which a regex tokenizer gets wrong. The index module is also checked to confirm it re-exports only Source_Modules (Requirements 2.7, 2.12).

### fast-check generators (`src/testing/generators.ts`)

A shared test-only module (never re-exported from `index.ts`, excluded from the build, never imported by Source_Modules) provides, using only fast-check 4 APIs:

- **`gsm7BasicText`** — `fc.string({ unit: fc.constantFrom(...basicChars) })`, strings sampled from the 127 basic-set characters.
- **`gsm7Text`** — `fc.string({ unit: fc.constantFrom(...basicChars, ...extensionChars) })`, so extension characters (including form feed) appear (Requirement 18.4). Used for the septet-model and additivity properties.
- **`astralText`** — `fc.string({ unit: "binary" })`, which produces astral (beyond-BMP) code points but no lone surrogates (verified). This replaces the removed `fc.fullUnicodeString()` wherever astral coverage is wanted (Requirement 18.4).
- **`loneSurrogateText`** — strings that embed unpaired surrogates, built by interleaving `fc.integer({ min: 0xd800, max: 0xdfff }).map((u) => String.fromCharCode(u))` with `astralText` fragments, to exercise the UCS-2 branch, the agreement property and the never-throws properties (Requirement 18.4). This is the only source of lone surrogates, since no fast-check 4 arbitrary emits them on its own.
- **`adversarialText`** — `fc.oneof` over `astralText` and `loneSurrogateText`, used as the arbitrary-string input for the dedicated never-throws properties (Requirements 18.9, 3.12, 7.7, 9.9).
- **`outOfSetCodePoint`** — a single code point outside both GSM-7 sets (astral characters and lone surrogates included), for the one-character fallback property.
- **`syntheticMsisdn`** — `"+2348000000"` followed by a zero-padded integer in `1`–`99` (`fc.integer({ min: 1, max: 99 })`), so every generated `phoneNumber` lies in the synthetic range `+2348000000001`–`+2348000000099` and nothing wider (Requirement 18.5).
- **`serviceCode`** — `*` + digit groups joined by `*` + `#`, matching the Service_Code grammar.
- **`validUssdRequest`** — an `fc.record` using `syntheticMsisdn` for `phoneNumber`, a placeholder `networkCode` constant (never a real operator code, Requirement 18.6), a non-empty `sessionId`, a `serviceCode`, and a `text` built by joining `*`-free inputs (and sometimes the empty string). Free-text fields draw from `astralText` plus the special characters `& = + %` and spaces, to drive the well-formed request round-trip (Property 6). A sibling **`loneSurrogateUssdRequest`** also mixes lone surrogates into `sessionId`/`networkCode`/`text` for the U+FFFD replacement round-trip (Property 7).
- **`replyBody` / `ussdReply`** — valid bodies (`CON `/`END ` + arbitrary `screenText`) and reply records with `astralText` `screenText`.
- **`httpReply`** — an `fc.record` mixing valid 2xx integer statuses with 5xx, other out-of-range integers, non-integer doubles and `NaN` (`fc.oneof` over `fc.integer`, `fc.double`, `fc.constant(NaN)`); `text/plain` variants, `null`, and other content types; valid and invalid bodies — to drive the validator strictness, classification and never-throws properties (Requirements 18.9, 9.9).
- **`screenLimits`** and **`protocolConfigOverrides`** — positive-integer limits/timings (`fc.integer({ min: 1 })`), plus an invalid-value variant (zero, negative, non-integer via `fc.double`, `NaN`) for the config-rejection property.
- **`duration`** — finite non-negative numbers for the boundary property, and a separate invalid generator (negative, `±Infinity`, `NaN`) for the invalid-duration property.
- **`echoMarker`** — a distinctive marker (an ≥8-character string drawn from a fixed non-colliding alphabet, or a number whose string form is ≥8 characters) planted into field values, bodies, content types and override values for the no-echo property (Property 35). Numbers are planted as the `HttpReply` status or a duration to confirm they are never stringified into a message.

Why property-based testing fits here: every unit under test is a pure function with input/output behaviour over a large or infinite input space (arbitrary strings, full Unicode, numbers), and the key guarantees are round-trips (request, text, reply), strictness biconditionals (reply, response validator), invariants (septet model, additivity, count/delimiter), and metamorphic relations (one-character fallback, decode corruption, way-back added-option, no-echo). None of this is IaC, UI rendering, simple CRUD, configuration-file validation, or a side-effect-only operation, so PBT is the right tool rather than snapshot or mock-based tests.

### Package setup and resolution verification (Requirements 1, 2.1–2.3, 14.5, 18.7)

`packages/protocol/package.json` declares `"name": "@ghost-callers/protocol"`, `"type": "module"`, the `exports` map with `@ghost-callers/source` → `./src/index.ts`, `types` → `./dist/index.d.ts`, `default` → `./dist/index.js` in that order, a `"typecheck": "tsc --noEmit"` script, a `"build": "tsc -p tsconfig.build.json"` script, zero `dependencies`, and zero `workspace:` references; any external version it ever lists is referenced as `"catalog:"`. The two tsconfigs are as described in Build and resolution model.

This is verified as a build/smoke check rather than a property:

- `pnpm typecheck` and `pnpm vitest run packages/protocol` pass from the repository root with no `dist/` present, which only succeeds if the source condition resolves `@ghost-callers/protocol` to `src/index.ts` (Requirements 1.5, 1.15, 18.7).
- `pnpm build` writes files only under `packages/protocol/dist/`, with no file compiled from a `*.test.ts` file or from `src/testing/**` (Requirements 1.18, 1.19) — asserted by listing `dist/` after a build.
- The source-condition behaviour is confirmed offline: `tsc --traceResolution` shows the package name resolving to `src/index.ts`, and `node` resolves the package to `dist/index.js` by default and to `src/index.ts` only under `--conditions=@ghost-callers/source` (self-reference via `import.meta.resolve`). These were run during design on the installed toolchain (Node 24.9.0, TypeScript 5.9.3, Vitest 5.1.2, Vite 8.4.1).
