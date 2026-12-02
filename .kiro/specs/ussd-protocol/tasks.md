# Implementation Plan: USSD protocol package (`@ghost-callers/protocol`)

## Overview

Build `packages/protocol` in TypeScript (ESM, `NodeNext`) as laid out in `design.md`. The build-and-resolution foundation comes first: the source export condition in the root `tsconfig.base.json` and a root `vitest.config.ts`, then the package scaffold. Next come the leaf modules `result.ts` and `gsm7.ts`, the shared fast-check generators, and the remaining modules in dependency order (`text`, `request`, `reply`, `http`, `back`, `screen`, `config`, `timing`). Each module's unit tests and property tests follow its implementation. The public entry `src/index.ts` is wired last, followed by the public-surface properties, the purity test and the package setup checks.

The toolchain facts are already verified in `design.md` (Node 24.9.0, TypeScript 5.9.3, Vitest 5.1.2, Vite 8.4.1, fast-check 4.11.0). Don't re-run experiments.

## Tasks

- [ ] 1. Set up the workspace build-and-resolution foundation
  - [ ] 1.1 Add the source export condition to the root `tsconfig.base.json`
    - Add `"customConditions": ["@ghost-callers/source"]` to `compilerOptions`; keep every existing option and the header comment
    - _Requirements: 1.11_
  - [ ] 1.2 Create the root `vitest.config.ts`
    - Import `defineConfig` from `vitest/config` and `defaultClientConditions`, `defaultServerConditions` from `vite`
    - Set `resolve.conditions: ["@ghost-callers/source", ...defaultClientConditions]` and `ssr.resolve.conditions: ["@ghost-callers/source", ...defaultServerConditions]`; keep both, because Vitest resolves test files through the SSR runner
    - Set no `test.include`, so default discovery `**/*.{test,spec}.?(c|m)[jt]s?(x)` stays; leave the root `test` script (`vitest run --passWithNoTests`) unchanged
    - _Requirements: 1.12, 1.13_

- [ ] 2. Scaffold `packages/protocol`
  - [ ] 2.1 Create `packages/protocol/package.json`
    - `"name": "@ghost-callers/protocol"`, `"version": "0.0.0"`, `"private": true`, `"license": "MIT"`, `"type": "module"`
    - `exports["."]` with the conditions in this exact order: `"@ghost-callers/source": "./src/index.ts"`, `"types": "./dist/index.d.ts"`, `"default": "./dist/index.js"`
    - Scripts `"typecheck": "tsc --noEmit"` and `"build": "tsc -p tsconfig.build.json"`
    - No `dependencies`, no `devDependencies` (`typescript`, `vitest` and `fast-check` come from the root), no `workspace:` references; any external package added later is referenced as `"catalog:"`
    - _Requirements: 1.1, 1.3, 1.6, 1.7, 1.8, 1.10, 1.14_
  - [ ] 2.2 Create `packages/protocol/tsconfig.json` and `packages/protocol/tsconfig.build.json`
    - `tsconfig.json`: `"extends": "../../tsconfig.base.json"`, `"include": ["src"]`, `"noEmit": true`, no `rootDir` or `outDir`
    - `tsconfig.build.json`: `"extends": "./tsconfig.json"`, `"noEmit": false`, `"rootDir": "src"`, `"outDir": "dist"`, `"customConditions": []`, `"exclude": ["src/**/*.test.ts", "src/testing/**"]`
    - _Requirements: 1.4, 1.16, 1.17_
  - [ ] 2.3 Create the placeholder public entry `packages/protocol/src/index.ts`
    - `export {};` plus a comment saying this is the only public entry and never re-exports anything from `src/testing/`; task 15.1 fills it in
    - _Requirements: 1.2, 2.7_

- [ ] 3. Implement the leaf modules `result.ts` and `gsm7.ts`
  - [ ] 3.1 Implement `src/result.ts`
    - `ErrorValue<Code>` (`code`, `message`, optional `field`, optional `index`), `Result<T, E = ErrorValue>`, and the helpers `ok`, `err` and `errorValue` with the signatures in design.md
    - `errorValue` adds `field` and `index` only when supplied; error values carry no stack, cause or environment data
    - _Requirements: 2.6, 19.1_
  - [ ] 3.2 Write unit tests for `result.ts` in `src/result.test.ts`
    - `ok` and `err` shapes; `errorValue` with and without `field`/`index` (no extra keys when omitted); an error value survives `JSON.parse(JSON.stringify(value))` unchanged
    - This is the first test file; every later test file follows the same rule and sits next to its module as `<module>.test.ts`
    - _Requirements: 1.9, 2.6, 19.1_
  - [ ] 3.3 Implement `src/gsm7.ts`
    - Copy `GSM7_BASIC_CHARS` and `GSM7_EXTENSION_CHARS` verbatim from design.md (Data Models, GSM 03.38 character tables)
    - Build `GSM7_BASIC_SET` and `GSM7_EXTENSION_SET` as `ReadonlySet<number>` with `Array.from(str, (ch) => ch.codePointAt(0) ?? -1)`
    - Export `isGsm7BasicCodePoint`, `isGsm7ExtensionCodePoint` and `isGsm7Text`; `isGsm7Text` iterates by code point with `for...of`, returns `true` for `""` and `false` for any lone surrogate
    - _Requirements: 10.2, 10.3, 10.8, 10.9, 10.10, 10.11, 10.12, 13.1_
  - [ ] 3.4 Write the GSM table-pinning unit tests in `src/gsm7.test.ts`
    - `GSM7_BASIC_SET.size` is 127, `GSM7_EXTENSION_SET.size` is 10, and the sets share no code point
    - ESC `U+001B` and backtick `U+0060` are in neither set; LF `U+000A` and CR `U+000D` are basic; form feed `U+000C` and each of `^ { } \ [ ~ ] | €` are extension and not basic
    - `isGsm7Text` anchors: `""`, `NGN 5,000` and `{PIN}` are GSM-7; `₦5,000`, `Hi 👋`, a lone `\uD800` and each smart-punctuation character (`‘ ’ “ ” … – —`) are not
    - This is the only test that catches a wrong table entry, because Property 21 reads the same tables as the meter
    - _Requirements: 10.8, 10.9, 10.10, 10.11, 10.12_

- [ ] 4. Create the shared fast-check generators
  - [ ] 4.1 Create `src/testing/generators.ts` with the base arbitraries
    - Use only fast-check 4 APIs; never `fc.fullUnicodeString`, `fc.string16bits`, `fc.unicodeString`, `fc.stringOf` or `fc.char`, which v4 removed
    - `gsm7BasicText` and `gsm7Text` via `fc.string({ unit: fc.constantFrom(...chars) })`, with the chars built from the exported GSM-7 sets; `gsm7Text` includes the extension characters, form feed included
    - `astralText` = `fc.string({ unit: "binary" })` (astral code points, no lone surrogates); `loneSurrogateText` interleaves `fc.integer({ min: 0xd800, max: 0xdfff }).map((u) => String.fromCharCode(u))` with `astralText` fragments and always contains at least one lone surrogate; `adversarialText` = `fc.oneof(astralText, loneSurrogateText)`
    - `outOfSetCodePoint`: one code point outside both GSM-7 sets (astral characters, lone surrogates, `₦`, the smart-punctuation characters and other BMP characters), filtered with the membership checks
    - `syntheticMsisdn`: `"+2348000000"` plus `fc.integer({ min: 1, max: 99 })` zero-padded to 3 digits, so every value lies in `+2348000000001`–`+2348000000099`; `PLACEHOLDER_NETWORK_CODE`: a fixed non-numeric placeholder that can't be a real operator's code
    - `serviceCode` (`*`, digit groups joined by `*`, then `#`); `validDuration` (finite, non-negative numbers, integers and doubles) and `invalidDuration` (negative numbers excluding `-0`, `Infinity`, `-Infinity`, `NaN`)
    - `echoMarker`: either a string of 8 or more characters from a fixed alphabet that can't occur in field names, error codes or message text (for example `QX7` followed by characters from `QXZJ79`), or a number whose string form has 8 or more characters (for example `-98765432`, `12345678.5`)
    - Export a shared `propertyParams` (`{ numRuns: 100 }` or more) that every property test passes to `fc.assert`; never catch `fc.assert` failures, so the seed and the shrunk counterexample stay in the report
    - Import only from Source_Modules (`../gsm7.js`); no Source_Module and not `src/index.ts` may import this file
    - Generators are pure fast-check arbitraries: no network, no LLM, no filesystem, no clock
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.9, 18.10_
  - [ ] 4.2 Write sanity tests for the generators in `src/testing/generators.test.ts`
    - Sample each arbitrary with `fc.sample` and a fixed seed, and assert: every `syntheticMsisdn` value is in the synthetic range; every `loneSurrogateText` value contains a lone surrogate; no `astralText` value contains one and some contain an astral code point; every `gsm7Text` value satisfies `isGsm7Text` and some contain an extension character; every `outOfSetCodePoint` value is outside both sets
    - _Requirements: 18.4, 18.5_

- [ ] 5. Checkpoint - foundation, leaf modules and generators
  - Run `pnpm install`, `pnpm typecheck` and `pnpm vitest run packages/protocol` from the repo root in PowerShell; never run `pnpm test:watch`.
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Implement the text codec `src/text.ts`
  - [ ] 6.1 Implement `parseText` and `serializeText`
    - `parseText("")` returns `[]`; any other text returns `text.split("*")`, keeping empty substrings
    - `serializeText` joins with `*` (an empty list gives `""`), or returns `input_contains_delimiter` with the `index` of the first input that contains `*`; the message names only the index
    - _Requirements: 5.1, 5.2, 6.1, 6.2, 19.1_
  - [ ] 6.2 Write unit tests for the text codec in `src/text.test.ts`
    - `""` gives `[]`; `1*2*5000` gives `["1", "2", "5000"]`; `1**2` gives `["1", "", "2"]`; `*` gives `["", ""]`
    - `serializeText([])` is ok `""`; `serializeText(["1", "2*3", "4*"])` is `input_contains_delimiter` with index 1
    - _Requirements: 5.1, 5.2, 6.1, 6.2_
  - [ ] 6.3 Write property test for the text parse count invariant
    - **Property 9: Text parse count invariant**
    - **Validates: Requirements 5.3**
    - Generate non-empty strings rich in `*` (a unit pool of `*`, digits and letters, mixed with `adversarialText`)
  - [ ] 6.4 Write property test for the text parse delimiter invariant
    - **Property 10: Text parse delimiter invariant**
    - **Validates: Requirements 5.4**
  - [ ] 6.5 Write property test for the text round-trip from text
    - **Property 11: Text round-trip from text**
    - **Validates: Requirements 6.3**
    - Include `""`, strings of only `*`, and `adversarialText`
  - [ ] 6.6 Write property test for the text round-trip from inputs
    - **Property 12: Text round-trip from inputs**
    - **Validates: Requirements 6.4**
    - Inputs are non-empty and `*`-free (`astralText` with `*` removed, `minLength: 1`)
  - [ ] 6.7 Write property test for delimiter rejection in `serializeText`
    - **Property 13: Serialize rejects a delimiter**
    - **Validates: Requirements 6.2**
    - Build lists with at least one `*`-bearing input at a random position; expect the index of the first offending input

- [ ] 7. Implement the request codec `src/request.ts`
  - [ ] 7.1 Implement `UssdRequest`, `decodeRequest` and `encodeRequest`
    - `decodeRequest` parses the body with `new URLSearchParams(body)` and checks the fields in the order `sessionId`, `serviceCode`, `phoneNumber`, `networkCode`, `text`, returning the first failing field: `getAll(name).length` of 0 gives `missing_field` and more than 1 gives `duplicate_field`; then an empty `sessionId` or `networkCode` gives `empty_field`, a `serviceCode` that doesn't match `^\*\d+(?:\*\d+)*#$` gives `invalid_service_code`, and a `phoneNumber` that doesn't match `^\+[1-9]\d{7,14}$` gives `invalid_phone_number`
    - An empty `text` is valid; extra form fields are ignored; each error carries `field`, and messages name only the field, never a value
    - `encodeRequest` appends the five fields to a `URLSearchParams` in the fixed order and returns `toString()`, so a lone surrogate comes out as `%EF%BF%BD`
    - `URLSearchParams` is the only non-ECMAScript global the package uses, and only in this module
    - _Requirements: 2.2, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 4.1, 4.2, 4.4, 19.1, 19.2_
  - [ ] 7.2 Write unit tests for the request codec in `src/request.test.ts`
    - A fixture body with `serviceCode` `*919#`, `phoneNumber` `+2348000000001`, `PLACEHOLDER_NETWORK_CODE` and an empty `text` decodes to the expected request; the same with `text` `1*2*5000`
    - `+` decodes to a space and `%26` to `&`; extra fields are ignored; `*384*1234#` is a valid service code
    - One example per error code, each with the right `field`; build invalid phone numbers in code by mutating a synthetic number (drop the `+`, make the first digit `0`, cut below 8 digits, insert a letter), so no non-synthetic number is ever written in a file
    - Precedence: a body missing `phoneNumber` and with an empty `sessionId` reports `empty_field` for `sessionId`
    - `encodeRequest` emits the five fields once each, in the fixed order; the `text` value `a\uD800b` encodes as `a%EF%BF%BDb` and decodes as `a\uFFFDb`
    - _Requirements: 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 4.1, 4.4, 18.5, 18.6_
  - [ ] 7.3 Add the request generators to `src/testing/generators.ts`
    - `validUssdRequest`: an `fc.record` with a non-empty `sessionId`, `serviceCode`, `syntheticMsisdn` as `phoneNumber`, a `networkCode` of `PLACEHOLDER_NETWORK_CODE` plus an optional free-text suffix (never a real operator's code, yet it still carries special characters), and a `text` made by joining `*`-free inputs (sometimes `""`); free text draws from `astralText` plus `&`, `=`, `+`, `%` and spaces
    - `loneSurrogateUssdRequest`: the same shape, mixing `loneSurrogateText` into `sessionId`, the `networkCode` suffix and `text`
    - `extraFormFields`: name/value pairs whose names are none of the five request fields
    - `invalidServiceCode` (strings that fail the Service_Code pattern) and `invalidPhoneNumber` (mutations of `syntheticMsisdn` that fail the E.164 pattern)
    - `replaceLoneSurrogates(s)`: replaces each lone surrogate with U+FFFD using a regex; don't use `String.prototype.toWellFormed`, which is ES2024 and outside the ES2023 lib
    - _Requirements: 18.4, 18.5, 18.6_
  - [ ] 7.4 Write the dedicated never-throws property test for `decodeRequest`
    - **Property 3: `decodeRequest` never throws**
    - **Validates: Requirements 3.12, 18.8, 18.9**
    - Use `adversarialText` as the body (lone surrogates and astral code points), plus random mixes of `=`, `&`, `%` and the five field names; any error code is one of the five documented codes
    - Keep this property separate from the shared totality property (Property 2)
  - [ ] 7.5 Write property test for the well-formed request round-trip
    - **Property 6: Request encode/decode round-trip (well-formed)**
    - **Validates: Requirements 3.2, 3.3, 3.5, 4.1, 4.2, 4.3**
    - Encode a `validUssdRequest`, append `extraFormFields`, decode, and expect an ok result deep-equal to the original
  - [ ] 7.6 Write property test for lone-surrogate replacement in the request round-trip
    - **Property 7: Request round-trip replaces lone surrogates with U+FFFD**
    - **Validates: Requirements 4.4, 4.5**
    - Expect the original with `replaceLoneSurrogates` applied to `sessionId`, `networkCode` and `text`
  - [ ] 7.7 Write property test for single-corruption classification
    - **Property 8: Decode classifies a single corruption**
    - **Validates: Requirements 3.6, 3.7, 3.8, 3.9, 3.10**
    - Corrupt exactly one field of an encoded `validUssdRequest` with `URLSearchParams`: drop it, duplicate it, empty `sessionId` or `networkCode`, replace `serviceCode` with `invalidServiceCode`, or replace `phoneNumber` with `invalidPhoneNumber`; assert both the code and `field`

- [ ] 8. Implement the reply codec `src/reply.ts`
  - [ ] 8.1 Implement `UssdReply`, `parseReply` and `formatReply`
    - `parseReply`: `""` gives `empty_body`; a body starting with `CON ` or `END ` gives ok with `screenText` = `body.slice(4)` unchanged; a body starting with `CON` or `END` otherwise gives `missing_space`; anything else gives `invalid_prefix`
    - `formatReply` returns `kind + " " + screenText`; messages name only the check
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 8.1, 19.1_
  - [ ] 8.2 Write unit tests for the reply codec in `src/reply.test.ts`
    - Ok: `CON Menu`, `END Bye`, `CON ` (empty screen text), `CON \n1. Send` (leading `\n` kept)
    - `missing_space`: `CON`, `CONMenu`, `END\nBye`; `invalid_prefix`: `con Menu`, ` CON Menu`, `\uFEFFCON Menu`, `Menu`; `empty_body`: `""`
    - `formatReply` examples, including empty screen text
    - _Requirements: 7.2, 7.3, 7.4, 7.5, 7.6, 8.1_
  - [ ] 8.3 Add the reply generators to `src/testing/generators.ts`
    - `ussdReply` (a `CON`/`END` kind with `astralText` screen text, including `""` and text that starts with `\n`), `replyBody` (formatted valid bodies), and `replyLikeBody` (one of `CON `, `END `, `CON`, `END`, `con `, ` CON `, `\uFEFFCON ` or no prefix, followed by `adversarialText`)
    - _Requirements: 18.4_
  - [ ] 8.4 Write the dedicated never-throws property test for `parseReply`
    - **Property 4: `parseReply` never throws**
    - **Validates: Requirements 7.7, 18.8, 18.9**
    - Use `adversarialText` as the body; any error code is one of `empty_body`, `missing_space`, `invalid_prefix`
    - Keep this property separate from the shared totality property (Property 2)
  - [ ] 8.5 Write property test for strict reply parsing
    - **Property 14: Reply parsing is strict**
    - **Validates: Requirements 7.2, 7.3, 7.8**
    - Use `replyLikeBody` so both branches are exercised
  - [ ] 8.6 Write property test for reply error classification
    - **Property 15: Reply error codes are classified**
    - **Validates: Requirements 7.4, 7.5, 7.6**
  - [ ] 8.7 Write property test for the reply round-trip from reply
    - **Property 16: Reply round-trip from reply**
    - **Validates: Requirements 8.1, 8.2**
  - [ ] 8.8 Write property test for the reply round-trip from body
    - **Property 17: Reply round-trip from body**
    - **Validates: Requirements 8.3**

- [ ] 9. Implement the response validator `src/http.ts`
  - [ ] 9.1 Implement `HttpReply` and `validateResponse`
    - Status check first: an integer from 200 to 299 passes (`Number.isInteger`); an integer from 500 to 599 gives `server_error`; any other value, including non-integers and `NaN`, gives `unexpected_status`
    - Content type next: `null` gives `wrong_content_type`; otherwise take the text before the first `;`, strip leading and trailing U+0020 spaces, lowercase ASCII `A`–`Z` only, and compare with `text/plain`
    - Body last: delegate to `parseReply` and return its error code unchanged on failure
    - Messages name only the failing check; never stringify the status or the content type
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 19.1, 19.2_
  - [ ] 9.2 Write unit tests for the response validator in `src/http.test.ts`
    - Ok with `text/plain`, `text/plain; charset=utf-8` and `Text/Plain`; `wrong_content_type` with `null`, `text/html` and `application/json`
    - `server_error` for 500 and 503 even with a valid body; `unexpected_status` for 199, 300, 302, 404, 200.5 and `NaN`
    - Precedence: 500 with a wrong content type and a bad body gives `server_error`; 200 with a `null` content type and a bad body gives `wrong_content_type`; 200 with `text/plain` and body `Menu` gives `invalid_prefix`
    - _Requirements: 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8_
  - [ ] 9.3 Add the `httpReply` generator to `src/testing/generators.ts`
    - `fc.record` with `status` from `fc.oneof` over 2xx integers, 5xx integers, other integers, non-integer doubles, `±Infinity` and `NaN`; `contentType` from `text/plain` variants (parameters, mixed case, surrounding spaces), `null`, other media types and `adversarialText`; `body` from `replyLikeBody` and `adversarialText`
    - _Requirements: 18.9_
  - [ ] 9.4 Write the dedicated never-throws property test for `validateResponse`
    - **Property 5: `validateResponse` never throws**
    - **Validates: Requirements 9.9, 18.8, 18.9**
    - Use `httpReply` with `adversarialText` bodies and content types and non-integer and `NaN` statuses; any error code is one of the documented codes
    - Keep this property separate from the shared totality property (Property 2)
  - [ ] 9.5 Write property test for strict response validation
    - **Property 18: Response validation is strict**
    - **Validates: Requirements 9.2, 9.10**
  - [ ] 9.6 Write property test for first-failing-check classification
    - **Property 19: Response validation classifies the first failing check**
    - **Validates: Requirements 9.4, 9.5, 9.6, 9.8**
  - [ ] 9.7 Write property test for body-error delegation
    - **Property 20: Response validation delegates body errors**
    - **Validates: Requirements 9.7**

- [ ] 10. Implement the back detector `src/back.ts`
  - [ ] 10.1 Implement `classifyInput` and `detectWayBack`
    - `classifyInput` is an exact match: `"0"` gives `back`, `"00"` gives `exit`, anything else gives `none`
    - `detectWayBack` first finds every maximal Number_Token with `/\d+(?:[.,]\d+)*/g`, then keeps a token equal to `0` or `00` only when the code point directly before and directly after it is not a letter (`/\p{L}/u`, code-point aware; text start and end count as non-letters)
    - Don't use a single lookbehind regex: when the lookbehind fails it can match a `0` inside a longer run such as `A00`
    - Return `{ back, exit, offersWayBack: back || exit }`
    - _Requirements: 16.1, 16.2, 16.3, 17.1, 17.2, 17.3_
  - [ ] 10.2 Write unit tests for the back detector in `src/back.test.ts`
    - `classifyInput` anchors: `0`, `00`, `""`, ` 0`, `0 `, `000`, `01`
    - Way back: `1. Send\n0. Back`, `00:Main menu`, `98.More 0.Back`, `Press 0 to go back`
    - No way back: `NGN 0.00`, `NGN 5,000`, `Acct 0012345678`, `10. Help`, `Code A0B`
    - _Requirements: 16.1, 16.2, 16.3, 17.4, 17.5_
  - [ ] 10.3 Write property test for exact-match input classification
    - **Property 32: Input classification is an exact match**
    - **Validates: Requirements 16.1, 16.2, 16.3, 16.4**
    - Mix `"0"`, `"00"`, near misses and `adversarialText`
  - [ ] 10.4 Write property test for the added-option way back
    - **Property 33: Way-back added-option**
    - **Validates: Requirements 17.1, 17.2, 17.6**
    - Labels start with a Unicode letter drawn from a pool that includes ASCII, Latin-1, Hausa (`ɓ ɗ ƙ`), Igbo and Yoruba (`ị ọ ụ ẹ ṣ`) and an astral letter such as `𝐀`
  - [ ] 10.5 Write property test for the no-zero rule
    - **Property 34: Way-back requires a zero**
    - **Validates: Requirements 17.3, 17.7**
    - Generate `adversarialText` with every `0` removed

- [ ] 11. Implement the screen meter `src/screen.ts`
  - [ ] 11.1 Implement `ScreenLimits`, `DEFAULT_SCREEN_LIMITS`, `ScreenMeasurement`, `measureScreen` and `measureReply`
    - `DEFAULT_SCREEN_LIMITS = { gsm7Septets: 182, ucs2Units: 80 }` is the only place these two defaults appear in the Source_Modules
    - Walk the text by code point with `for...of`; GSM-7 text costs 1 per basic and 2 per extension character; otherwise the encoding is `ucs2` and the length is `text.length` (UTF-16 code units)
    - `nonGsm7` lists the distinct out-of-set code points as strings in first-occurrence order (an insertion-ordered `Set`), empty for GSM-7 text
    - `limit` is `gsm7Septets` or `ucs2Units` by encoding; `overLimit` is `length > limit`; omitted limits fall back to `DEFAULT_SCREEN_LIMITS`
    - `measureReply` measures only `reply.screenText`, never the `CON `/`END ` prefix
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 11.1, 11.2, 11.3, 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 14.5, 14.6_
  - [ ] 11.2 Write unit tests for the screen meter in `src/screen.test.ts`
    - `NGN 5,000` is `gsm7`, length 9; `{PIN}` is `gsm7`, length 7; `""` is `gsm7`, length 0; a form feed costs 2
    - `₦5,000` is `ucs2`, length 6, `nonGsm7` `["₦"]`; `Hi 👋` is `ucs2`, length 5
    - Smart punctuation: each of `‘ ’ “ ” … – —`, alone and embedded in GSM-7 text, gives `ucs2` with `nonGsm7` equal to exactly that character; `Sent…` gives `ucs2`, length 5, `["…"]`
    - Default limits: 182 basic characters are not over the limit and 183 are; 180 basic characters plus one `{` (182 septets) are not over; with no limits passed, `limit` is 182 for GSM-7 and 80 for UCS-2
    - `measureReply` of `CON ` plus 182 basic characters reports length 182, not over
    - _Requirements: 10.4, 10.5, 10.6, 10.7, 11.4, 11.5, 11.6, 12.5, 12.6, 12.7, 12.8_
  - [ ] 11.3 Write property test for GSM-7/UCS-2 agreement
    - **Property 21: GSM-7 / UCS-2 agreement**
    - **Validates: Requirements 10.1, 11.1, 13.1**
    - Mix `gsm7Text`, `adversarialText`, and `gsm7Text` with one `outOfSetCodePoint` inserted
  - [ ] 11.4 Write property test for the septet model
    - **Property 22: Septet model**
    - **Validates: Requirements 10.1, 10.2, 10.3, 13.2**
    - Compute the expected count independently from the sets; also check code-point count ≤ length ≤ 2 × code-point count
  - [ ] 11.5 Write property test for UCS-2 length
    - **Property 23: UCS-2 length**
    - **Validates: Requirements 11.1, 13.3**
    - Generate UCS-2 text by inserting at least one `outOfSetCodePoint` into `adversarialText`
  - [ ] 11.6 Write property test for septet additivity
    - **Property 24: Septet additivity**
    - **Validates: Requirements 13.4**
  - [ ] 11.7 Write property test for the one-character UCS-2 fallback
    - **Property 25: One-character UCS-2 fallback**
    - **Validates: Requirements 13.5**
  - [ ] 11.8 Write property test for ordered non-GSM-7 code points
    - **Property 26: Non-GSM-7 code points are listed in order**
    - **Validates: Requirements 11.2, 11.3**
  - [ ] 11.9 Add the `screenLimits` generator to `src/testing/generators.ts`
    - Positive integers, mostly in small ranges (for example 1 to 400) so both over-limit and within-limit cases occur
    - _Requirements: 13.6, 18.10_
  - [ ] 11.10 Write property test for the over-limit flag
    - **Property 27: Over-limit flag tracks the applicable limit**
    - **Validates: Requirements 12.1, 12.2, 12.3, 12.4, 12.5, 13.6**

- [ ] 12. Implement the config resolver `src/config.ts`
  - [ ] 12.1 Implement `ProtocolConfig`, the defaults, the metadata and `resolveConfig`
    - `ProtocolConfig extends ScreenLimits` and adds `replyDeadlineMs` and `sessionLifetimeMs`
    - `DEFAULT_PROTOCOL_CONFIG` spreads `DEFAULT_SCREEN_LIMITS` (imported from `./screen.js`) and adds `replyDeadlineMs: 10000` and `sessionLifetimeMs: 180000`; `PROTOCOL_CONFIG_METADATA = { assumptions: ["sessionLifetimeMs"] }`
    - `resolveConfig` checks overrides in the order `gsm7Septets`, `ucs2Units`, `replyDeadlineMs`, `sessionLifetimeMs`; a key that is absent or `undefined` keeps its default; any other value that is not a positive integer gives `invalid_config` with `field` set to the first such key; otherwise merge the overrides over the defaults
    - Messages name only the field, never the value
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.6, 14.7, 14.8, 19.1, 19.2_
  - [ ] 12.2 Write unit tests for the config resolver in `src/config.test.ts`
    - `DEFAULT_PROTOCOL_CONFIG` holds 182, 80, 10000 and 180000; its screen ceilings equal `DEFAULT_SCREEN_LIMITS`; `PROTOCOL_CONFIG_METADATA.assumptions` is `["sessionLifetimeMs"]`
    - `resolveConfig()` and `resolveConfig({})` return the defaults; a resolved config is accepted by `measureScreen` as `ScreenLimits`
    - `invalid_config` for `0`, `-1`, `1.5`, `NaN` and `Infinity`, naming the field; with two invalid fields, the first in the fixed order is named
    - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.6, 14.7, 14.8_
  - [ ] 12.3 Add the config generators to `src/testing/generators.ts`
    - `protocolConfigOverrides` (a partial record of positive integers, keys sometimes absent), `invalidProtocolConfigOverrides` (at least one value that is zero, negative, non-integer, `±Infinity` or `NaN`), and `protocolConfig` (a full config of positive integers)
    - _Requirements: 14.3, 14.4, 14.8, 18.10_
  - [ ] 12.4 Write property test for the config override merge
    - **Property 28: Config override merge**
    - **Validates: Requirements 14.3**
  - [ ] 12.5 Write property test for invalid config overrides
    - **Property 29: Config rejects invalid overrides, naming the first in order**
    - **Validates: Requirements 14.4, 14.8**

- [ ] 13. Implement the timing checks `src/timing.ts`
  - [ ] 13.1 Implement `checkReplyDeadline` and `checkSessionLifetime`
    - Reject a negative, infinite or `NaN` duration with `invalid_duration` (`-0` counts as zero, so it is valid)
    - Report `late` when `durationMs > config.replyDeadlineMs` and `expired` when `elapsedMs > config.sessionLifetimeMs`; read both limits only from the `config` argument
    - Messages never contain the duration
    - _Requirements: 14.5, 15.1, 15.2, 15.3, 19.1, 19.2_
  - [ ] 13.2 Write unit tests for the timing checks in `src/timing.test.ts`
    - With `DEFAULT_PROTOCOL_CONFIG`: 0 ms and exactly 10000 ms are on time and 10001 ms is late; 180000 ms is alive and 180001 ms is expired
    - `-1`, `Infinity`, `-Infinity` and `NaN` give `invalid_duration` for both functions
    - _Requirements: 15.1, 15.2, 15.3, 15.4_
  - [ ] 13.3 Write property test for the timing boundary comparison
    - **Property 30: Timing boundary comparison**
    - **Validates: Requirements 15.1, 15.2**
    - Use `protocolConfig` and `validDuration`, plus durations at each limit minus 1, the limit itself, and the limit plus 1
  - [ ] 13.4 Write property test for invalid durations
    - **Property 31: Timing rejects invalid durations**
    - **Validates: Requirements 15.3**

- [ ] 14. Checkpoint - all modules
  - Run `pnpm typecheck` and `pnpm vitest run packages/protocol` from the repo root in PowerShell, with no `packages/protocol/dist/` present (no earlier task runs `pnpm build`), so this run also covers the fresh-clone case.
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 1.15, 18.7_

- [ ] 15. Wire the public entry and check the whole public surface
  - [ ] 15.1 Fill in `src/index.ts`
    - Re-export the values with `export { ... } from "./<module>.js"` and the types with `export type { ... } from "./<module>.js"` for `result`, `gsm7`, `request`, `text`, `reply`, `http`, `screen`, `config`, `timing` and `back`, matching the surface in design.md
    - Nothing from `./testing/` and no `.test.js` specifier
    - _Requirements: 1.2, 2.7, 2.12_
  - [ ] 15.2 Write property test for determinism in `src/index.test.ts`
    - **Property 1: Public functions are deterministic**
    - **Validates: Requirements 2.4**
    - Import from `./index.js`; one fast-check property generates arguments for every public function (`adversarialText` for strings, `fc.double()` with `NaN` for numbers, the shared record generators), calls each function twice and asserts `toStrictEqual`
  - [ ] 15.3 Write property test for totality in `src/index.test.ts`
    - **Property 2: Public functions are total**
    - **Validates: Requirements 2.5**
    - Cover every public function except `decodeRequest`, `parseReply` and `validateResponse`, with adversarial strings, lone surrogates, astral code points, `NaN`, `±Infinity`, negatives and non-integers (limits and configs included); no call throws, and every error code returned is in that function's documented set
  - [ ] 15.4 Write property test for error messages without input values in `src/index.test.ts`
    - **Property 35: Error messages do not echo input**
    - **Validates: Requirements 19.1, 19.2, 19.3**
    - Plant an `echoMarker` in failing calls: a `serviceCode` or `phoneNumber` value and a whole body for `decodeRequest`; an input plus `*` for `serializeText`; the body and `CON` plus the marker for `parseReply`; a numeric status, a content type and a body for `validateResponse`; a numeric override for `resolveConfig`; a negative numeric duration for both timing checks
    - Assert each call fails and `error.message` contains zero occurrences of `String(marker)`

- [ ] 16. Implement the source purity test `src/purity.test.ts`
  - [ ] 16.1 Implement the scanner and run it over every Source_Module
    - Find the package `src/` folder from `import.meta.url`; list every `.ts` file under it except `*.test.ts` and anything under `src/testing/`; assert the list includes `index.ts` and every module in design.md, so the scan can't pass on an empty set
    - Parse each file with `ts.createSourceFile` (`import ts from "typescript"`) and walk the AST
    - Check every import declaration, export-from declaration, `import()` call and `import x = require(...)`: fail when the specifier doesn't start with `./`, starts with `node:` (reported as its own violation), or resolves relative to the file into `src/testing/` or to a `.test.js`/`.test.ts` file; fail on an `import()` whose argument isn't a string literal, since it can't be checked
    - Fail on the identifiers `process`, `Buffer`, `Date`, `setTimeout`, `setInterval` and `fetch` used as code (skip the name side of a property access such as `x.Date` and property-assignment keys), and on `Math.random` as a property or element access; comments and string or template text aren't identifiers, so they're ignored
    - Fail on `URLSearchParams` in any Source_Module other than `request.ts`
    - Collect every violation as `<file relative to the package>: <specifier or identifier>` and assert the list is empty, so one run names every problem
    - `node:fs` is used here only to read the package's own source
    - _Requirements: 2.1, 2.2, 2.3, 2.7, 2.8, 2.9, 2.10, 2.11, 2.12, 2.13_
  - [ ] 16.2 Write fixture checks for the scanner in `src/purity.test.ts`
    - Feed in-memory sources to the scanner and assert it flags `import fs from "node:fs"`, `import x from "../x.js"`, `import { a } from "./testing/generators.js"`, `export * from "./text.test.js"`, `await import("node:fs")`, `import("./" + name)`, `Date.now()`, `new Date()`, `Math.random()`, `setTimeout(f, 1)`, `process.env.X`, `fetch(u)` and `Buffer.from("")`, each naming the file and the specifier or identifier
    - Assert it doesn't flag `// Date.now()`, `"process"`, `` `fetch` ``, `/Date/`, `obj.Date`, `{ fetch: 1 }` or `import { ok } from "./result.js"`
    - _Requirements: 2.9, 2.10, 2.11, 2.13_

- [ ] 17. Implement the package setup and resolution checks `src/package.test.ts`
  - [ ] 17.1 Write the manifest and tsconfig checks
    - Read `packages/protocol/package.json` with `JSON.parse`, and `tsconfig.json`, `tsconfig.build.json` and the root `tsconfig.base.json` with `ts.readConfigFile` (it handles comments)
    - Assert the name and `"type": "module"`; `Object.keys(exports["."])` is exactly `["@ghost-callers/source", "types", "default"]` with targets `./src/index.ts`, `./dist/index.d.ts` and `./dist/index.js`; the two scripts; no `dependencies` entries; no `typescript`, `vitest` or `fast-check` entry; no value starting with `workspace:`; every listed external version is `catalog:`
    - Assert the `tsconfig.json` and `tsconfig.build.json` fields from task 2.2, and that the base config's `customConditions` contains `@ghost-callers/source`
    - _Requirements: 1.1, 1.3, 1.4, 1.6, 1.7, 1.8, 1.10, 1.11, 1.14, 1.16, 1.17_
  - [ ] 17.2 Write the build-program checks
    - Parse `tsconfig.build.json` with `ts.getParsedCommandLineOfConfigFile`; assert `noEmit` is off, `rootDir` is `src`, `outDir` is `dist`, `customConditions` is empty, and no root file is a `*.test.ts` file or under `src/testing/`
    - Build `ts.createProgram` from the parsed config (no emit) and assert no file under `packages/protocol/src/testing/` and no `*.test.ts` file is among `program.getSourceFiles()`, which catches a Source_Module importing test code that tsc would compile despite `exclude`
    - Assert every path from `ts.getOutputFileNames` for each root file is under `packages/protocol/dist/`; normalise path separators to `/` for Windows; give this test a longer timeout because creating the program takes a few seconds; write no files
    - _Requirements: 1.16, 1.18, 1.19, 2.12_
  - [ ] 17.3 Write the source-condition resolution checks
    - `ts.resolveModuleName("@ghost-callers/protocol", <path of src/index.ts>, <options from tsconfig.json>, ts.sys, undefined, undefined, ts.ModuleKind.ESNext)` resolves to `packages/protocol/src/index.ts` (package self-reference through the source condition, with no `dist/` needed)
    - `import * as viaName from "@ghost-callers/protocol"` and `import * as viaPath from "./index.js"`: assert `viaName.parseText` is the same function as `viaPath.parseText`, which shows Vitest's SSR resolution picks the source condition even when `dist/` exists; if Vitest can't resolve a package self-reference, use an equivalent offline in-package resolution check instead, as design.md allows
    - Load the root `vitest.config.ts` through a dynamic `import()` of a computed file URL (so the root config isn't pulled into the package's typecheck program); assert `resolve.conditions` and `ssr.resolve.conditions` both start with `@ghost-callers/source`, followed by Vite's `defaultClientConditions` and `defaultServerConditions` respectively, and that `test.include` is not set
    - _Requirements: 1.11, 1.12, 1.13, 1.15_

- [ ] 18. Final checkpoint - install, typecheck, build and test
  - From the repo root in PowerShell, run in order: `pnpm install`, `pnpm typecheck`, `pnpm build`, `pnpm test`. Never run `pnpm test:watch`.
  - After `pnpm build`, confirm that `packages/protocol/dist/` contains no file compiled from a `*.test.ts` file and no `testing/` folder, and that no `.js`, `.d.ts` or `.map` file was written into `packages/protocol/src/`.
  - Ensure all tests pass, ask the user if questions arise.
  - _Requirements: 1.5, 1.15, 1.18, 1.19, 18.7_

## Notes

- No sub-task is marked optional. Requirement 18 makes the property suite part of the feature, Requirement 2.8 requires the purity test, and the product steering lists property tests under "never cut".
- Every property test is one `fc.assert(fc.property(...), propertyParams)` with at least 100 runs, carrying the comment tag `// Feature: ussd-protocol, Property N: <property text>`. Don't wrap `fc.assert` in a `try`/`catch`; its failure report holds the seed and the shrunk counterexample.
- Each test file sits next to its module as `<module>.test.ts`. `index.test.ts`, `purity.test.ts` and `package.test.ts` cover the public surface, source purity and package setup.
- Synthetic data only: phone numbers are `+2348000000001` to `+2348000000099` in E.164 form, `networkCode` is the placeholder, and no real name or number appears in any fixture.
- Tests run offline and deterministically, with no network and no LLM. `node:fs` appears only in `purity.test.ts` and `package.test.ts`, to read the package's own files and the root config.
- TypeScript rules: relative imports end in `.js`; type-only symbols use `import type` and `export type`; narrow indexed lookups instead of using `!`.
- Out of scope, as in design.md: menu screens, rewriting text to be GSM-7 safe, the network and timing model, evidence ids, the synthetic-MSISDN checker and HTTP transport.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "2.1", "2.2", "2.3"] },
    { "id": 1, "tasks": ["3.1", "3.3"] },
    { "id": 2, "tasks": ["3.2", "3.4", "4.1"] },
    { "id": 3, "tasks": ["4.2"] },
    { "id": 4, "tasks": ["5"] },
    { "id": 5, "tasks": ["6.1", "7.1", "8.1", "10.1"] },
    { "id": 6, "tasks": ["6.2", "7.2", "7.3", "8.2", "9.1", "10.2", "11.1"] },
    { "id": 7, "tasks": ["6.3", "7.4", "8.3", "8.4", "9.2", "10.3", "11.2", "12.1"] },
    { "id": 8, "tasks": ["6.4", "7.5", "8.5", "9.3", "10.4", "11.3", "12.2", "13.1"] },
    { "id": 9, "tasks": ["6.5", "7.6", "8.6", "9.4", "10.5", "11.4", "11.9", "13.2"] },
    { "id": 10, "tasks": ["6.6", "7.7", "8.7", "9.5", "11.5", "12.3"] },
    { "id": 11, "tasks": ["6.7", "8.8", "9.6", "11.6", "12.4", "13.3"] },
    { "id": 12, "tasks": ["9.7", "11.7", "12.5", "13.4"] },
    { "id": 13, "tasks": ["11.8"] },
    { "id": 14, "tasks": ["11.10"] },
    { "id": 15, "tasks": ["14"] },
    { "id": 16, "tasks": ["15.1"] },
    { "id": 17, "tasks": ["15.2", "16.1", "17.1"] },
    { "id": 18, "tasks": ["15.3", "16.2", "17.2"] },
    { "id": 19, "tasks": ["15.4", "17.3"] },
    { "id": 20, "tasks": ["18"] }
  ]
}
```
