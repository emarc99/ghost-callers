# Requirements Document

## Introduction

`@ghost-callers/protocol` (folder `packages/protocol`) is the base layer of Ghost Callers. It defines the Africa's Talking USSD callback types and the pure functions that every other part of the project uses to read and write that format: the form POST request, the `*`-joined `text` field, the `CON`/`END` reply, the GSM-7 and UCS-2 screen length, the protocol limits, and the `0`/`00` back and exit conventions.

Haunted Bank's browser-safe engine, the simulated phone, the evidence package and the web app all depend on this package. The package therefore has no workspace dependencies, no runtime dependencies, and no Node APIs, I/O or timers. The protocol rules come from `.kiro/steering/ussd-protocol.md`, which is authoritative where this document and the steering file differ.

Every parsing and validating function returns a Result value instead of throwing. A broken USSD service under test then produces an error value that the simulator can record as a measurement, and the test run keeps going.

Decisions made while writing these requirements, for review:

- Form feed (U+000C) is in the GSM 03.38 default extension table, so it costs 2 septets alongside the nine characters `{ } [ ] ~ \ | ^ €` named in the steering file.
- UCS-2 length is measured in UTF-16 code units, so a character outside the Basic Multilingual Plane (most emoji) costs 2 against the 80-unit ceiling.
- The HTTP reply check accepts only 2xx status codes. The steering file names 5xx as invalid; other non-2xx codes are also rejected, with their own error code.
- `CON ` and `END ` followed by empty screen text are valid format. Length is measured separately and is not a format rule.
- The screen back/exit detector errs toward finding a way back. A `no_way_back` measurement built on it can then only be recorded when the screen offers neither `0` nor `00`, which keeps that receipt true.
- Workspace packages expose their TypeScript source under the custom export condition `@ghost-callers/source`. The root `tsconfig.base.json` and the root Vitest config set that condition and Node at runtime does not. `pnpm typecheck` and `pnpm test` therefore work on a fresh clone with no build, while Node loads the built `dist/` files.
- The package has two tsconfigs. `tsconfig.json` typechecks everything in `src`, tests included, and emits nothing. `tsconfig.build.json` emits only the non-test source files into `dist/` and clears the source condition, so a build reads its dependencies' built declarations instead of their source.
- The request encode/decode round-trip covers only field values without lone surrogates. `URLSearchParams` replaces each lone surrogate with U+FFFD (checked on the installed Node: `a\uD800b` comes back as `a\uFFFDb`), and an HTTP body in UTF-8 cannot carry a lone surrogate anyway. Decoding still returns a Result without throwing for every string, lone surrogates included.

Out of scope: building menu screens, rewriting text to be GSM-7 safe (for example `₦` to `NGN`), the network and timing model (`packages/phone`), evidence ids (`packages/evidence`), the synthetic MSISDN checker (`scripts/check-no-secrets.mjs`), and HTTP transport.

## Glossary

- **Protocol_Package**: the workspace package `@ghost-callers/protocol` in `packages/protocol`.
- **Protocol_Test_Suite**: the Vitest and fast-check tests in `packages/protocol/src/*.test.ts`, together with the shared generators in the Test_Support_Modules.
- **Test_Support_Module**: a file under `packages/protocol/src/testing/`, such as the shared fast-check generators. Test_Support_Modules belong to the Protocol_Test_Suite, not to the public API.
- **Source_Module**: a file under `packages/protocol/src/` that is neither a `*.test.ts` file nor a Test_Support_Module.
- **Purity_Test**: the Protocol_Test_Suite test that scans every Source_Module for forbidden module specifiers and globals.
- **Source_Condition**: the custom package export condition `@ghost-callers/source`. When a resolver sets the Source_Condition, an import of a workspace package resolves to the package's TypeScript source instead of its Build_Output.
- **Base_TSConfig**: the root `tsconfig.base.json`, which every package tsconfig extends.
- **Root_Vitest_Config**: the root `vitest.config.ts`, which Vitest loads when tests run from the repository root.
- **Typecheck_Config**: `packages/protocol/tsconfig.json`, the tsconfig that the `typecheck` script uses.
- **Build_Config**: `packages/protocol/tsconfig.build.json`, the tsconfig that the `build` script uses.
- **Build_Output**: the files that the `build` script writes under `packages/protocol/dist/`.
- **Gateway**: the party that sends USSD callback requests to a USSD_Service. In production this is Africa's Talking; in Ghost Callers it is the simulated phone.
- **USSD_Service**: the HTTP handler behind a callback URL that receives a Ussd_Request and returns a reply, for example Haunted Bank `*919#`.
- **Result**: a discriminated union value, either `{ ok: true, value }` or `{ ok: false, error }`, where `error` holds an Error_Code and a human-readable message.
- **Error_Code**: a stable, machine-readable string literal that names one failure, drawn from the documented set of the function that returns it.
- **Lone_Surrogate**: a UTF-16 code unit from U+D800 to U+DFFF that is not part of a high-surrogate, low-surrogate pair.
- **Well_Formed_Text**: a string that contains zero Lone_Surrogates.
- **Echo_Marker**: a distinctive value that a test plants in an input to detect input echo in error messages. An Echo_Marker is either a string of at least 8 characters or a number whose JavaScript string form has at least 8 characters, and appears in no field name, Error_Code or fixed message text of the Protocol_Package. Examples: `QX7ECHOMARK`, `-98765432`.
- **Ussd_Request**: the typed callback request with the string fields `sessionId`, `serviceCode`, `phoneNumber`, `networkCode` and `text`.
- **Form_Body**: a request body string in `application/x-www-form-urlencoded` format.
- **Request_Codec**: the component that decodes a Form_Body into a Ussd_Request and encodes a Ussd_Request into a Form_Body.
- **Service_Code**: a string made of `*`, then one or more groups of ASCII digits separated by `*`, then `#`, for example `*919#` or `*384*1234#`.
- **E164_Number**: a string made of `+` followed by 8 to 15 ASCII digits, the first of which is 1 to 9, for example `+2348000000001`.
- **Text_Field**: the value of the `text` field: every Input so far joined with `*`, and the empty string on the first request of a session.
- **Input**: one entry the caller made in one step, such as a keypress (`1`) or a typed value (`5000`).
- **Text_Codec**: the component that parses a Text_Field into a list of Inputs and serializes a list of Inputs into a Text_Field.
- **Reply_Body**: the body string of an HTTP response from a USSD_Service.
- **Reply_Kind**: `CON` (the session stays open and waits for input) or `END` (the session closes).
- **Reply_Prefix**: a Reply_Kind followed by exactly one U+0020 space: `CON ` or `END `.
- **Screen_Text**: the part of a Reply_Body after the Reply_Prefix, which is the text the handset shows. Lines are separated by `\n`.
- **Ussd_Reply**: the typed reply with a `kind` (a Reply_Kind) and a `screenText` (the Screen_Text).
- **Reply_Codec**: the component that parses a Reply_Body into a Ussd_Reply and formats a Ussd_Reply into a Reply_Body.
- **Http_Reply**: a plain value describing an HTTP response with a `status` (number), a `contentType` (string or null) and a `body` (string). The value holds no network objects.
- **Media_Type**: the part of a Content-Type value before the first `;`, with surrounding spaces removed, compared ASCII case-insensitively.
- **Response_Validator**: the component that checks an Http_Reply and returns a Ussd_Reply or an error.
- **GSM7_Basic_Set**: the 127 characters of the GSM 03.38 default alphabet (3GPP TS 23.038), which includes LF and CR and excludes the escape code 0x1B.
- **GSM7_Extension_Set**: the characters of the GSM 03.38 default extension table, reached through the escape code: form feed (U+000C), `^`, `{`, `}`, `\`, `[`, `~`, `]`, `|` and `€`.
- **GSM7_Text**: a string in which every code point belongs to the GSM7_Basic_Set or the GSM7_Extension_Set. The empty string is GSM7_Text.
- **UCS2_Text**: a string that is not GSM7_Text, because the string contains at least one code point outside both sets (including a Lone_Surrogate).
- **Smart_Punctuation**: the seven characters U+2018 `‘`, U+2019 `’`, U+201C `“`, U+201D `”`, U+2026 `…`, U+2013 `–` and U+2014 `—`. Editors and LLM output often put them in place of plain `'`, `"`, `...` and `-`. None of the seven belongs to the GSM7_Basic_Set or the GSM7_Extension_Set.
- **Septet_Length**: the number of GSM7_Basic_Set characters in a GSM7_Text plus twice the number of GSM7_Extension_Set characters.
- **UTF16_Length**: the number of UTF-16 code units in a string (the JavaScript `length`).
- **Screen_Meter**: the single shared component that measures Screen_Text length for the bank, the phone and the evidence package.
- **Screen_Measurement**: the Screen_Meter output: the encoding (`gsm7` or `ucs2`), the length, the applicable limit, an over-limit flag, and the distinct non-GSM-7 characters found.
- **Screen_Limits**: the configured screen ceilings: `gsm7Septets` (default 182) and `ucs2Units` (default 80).
- **Protocol_Config**: the configuration holding the Screen_Limits, `replyDeadlineMs` (default 10000) and `sessionLifetimeMs` (default 180000).
- **Config_Resolver**: the component that merges caller-supplied overrides with the default Protocol_Config and checks the values.
- **Timing_Check**: the component that compares a measured duration with the reply deadline or the session lifetime from a Protocol_Config.
- **Back_Detector**: the component that classifies Inputs as back or exit, and reports whether a Screen_Text offers a way back.
- **Back_Input**: an Input that is exactly `0`.
- **Exit_Input**: an Input that is exactly `00`.
- **Number_Token**: a maximal run of ASCII digits in a Screen_Text, where a single `.` or `,` belongs to the run only when a digit comes directly before and directly after the `.` or `,`. Examples: `0`, `00`, `0.00`, `5,000`.
- **Way_Back_Key**: a Number_Token equal to `0` or `00` whose directly preceding character and directly following character are not Unicode letters (start and end of text count as non-letters).

## Requirements

### Requirement 1: Package setup

**User Story:** As a Ghost Callers developer, I want the protocol package set up like every other workspace package, so that the root build, typecheck and test commands cover the package.

#### Acceptance Criteria

1. THE Protocol_Package SHALL declare the name `@ghost-callers/protocol` and `"type": "module"` in `packages/protocol/package.json`.
2. THE Protocol_Package SHALL expose the public API from the entry module `packages/protocol/src/index.ts`.
3. THE Protocol_Package SHALL define a `typecheck` script that runs `tsc --noEmit` and a `build` script that runs `tsc -p tsconfig.build.json`.
4. THE Protocol_Package SHALL provide a Typecheck_Config at `packages/protocol/tsconfig.json` that extends `../../tsconfig.base.json`, includes `src` with the test files and Test_Support_Modules, and sets `noEmit` to `true`, so that the `typecheck` script checks the tests as well as the Source_Modules.
5. WHEN `pnpm typecheck` runs from the repository root, THE Protocol_Package SHALL typecheck with zero errors under the strict settings of `tsconfig.base.json`, including `noUncheckedIndexedAccess` and `verbatimModuleSyntax`.
6. THE Protocol_Package manifest SHALL contain zero `dependencies` entries and zero `workspace:` references.
7. THE Protocol_Package SHALL take `typescript`, `vitest` and `fast-check` from the root devDependencies.
8. WHERE the Protocol_Package manifest lists an external package, THE Protocol_Package manifest SHALL reference that package's version as `"catalog:"`, with the version defined in `pnpm-workspace.yaml`.
9. THE Protocol_Package SHALL place each test file next to the module under test, named `<module>.test.ts`.
10. THE Protocol_Package manifest SHALL define an `exports` entry for `"."` whose conditions are, in this order, `"@ghost-callers/source"` mapped to `./src/index.ts`, `"types"` mapped to `./dist/index.d.ts` and `"default"` mapped to `./dist/index.js`.
11. THE Base_TSConfig SHALL set `"customConditions": ["@ghost-callers/source"]`, so that `pnpm typecheck` and editors resolve workspace packages to TypeScript source without a build.
12. THE Root_Vitest_Config SHALL place the Source_Condition ahead of Vite's default resolve conditions, for both client resolution and SSR resolution.
13. THE Root_Vitest_Config SHALL keep Vitest's default test discovery pattern `**/*.{test,spec}.?(c|m)[jt]s?(x)`.
14. WHEN Node.js imports `@ghost-callers/protocol` at runtime, which sets no Source_Condition, THE Protocol_Package SHALL resolve the import to `./dist/index.js` through the `"default"` condition.
15. WHEN `pnpm typecheck` or `pnpm test` runs on a fresh clone with no `packages/protocol/dist/` directory, THE Protocol_Package SHALL resolve imports of `@ghost-callers/protocol` to `src/index.ts` through the Source_Condition, so that the command completes with zero module resolution errors.
16. THE Protocol_Package SHALL provide a Build_Config at `packages/protocol/tsconfig.build.json` that extends `./tsconfig.json`, sets `noEmit` to `false`, `rootDir` to `"src"` and `outDir` to `"dist"`, and excludes `src/**/*.test.ts` and `src/testing/**`.
17. THE Build_Config SHALL set `customConditions` to `[]`, so that a build reads the built `dist` declarations of workspace dependencies instead of their source.
18. WHEN `pnpm build` runs, THE Protocol_Package build SHALL write files only under `packages/protocol/dist/`, with zero files written into `packages/protocol/src/`.
19. THE Build_Output SHALL contain zero files compiled from `*.test.ts` files and zero files compiled from Test_Support_Modules.

### Requirement 2: Pure, browser-safe, total functions

**User Story:** As the developer of the Haunted Bank engine and the web app, I want the protocol functions to be pure and browser-safe, so that the browser bundle pulls in no Node code and the results do not depend on the environment.

#### Acceptance Criteria

1. THE Protocol_Package Source_Modules SHALL import only other modules inside `packages/protocol/src`. This rule exempts `*.test.ts` files and Test_Support_Modules under `src/testing/`.
2. THE Protocol_Package Source_Modules SHALL limit global references to ECMAScript built-ins and the WHATWG `URLSearchParams` class.
3. THE Protocol_Package public functions SHALL compute each result only from the function arguments, without reading the clock, random numbers, timers, the network, the filesystem or environment variables.
4. FOR ALL arguments of the declared parameter types, each Protocol_Package public function SHALL return deep-equal results when called twice with the same arguments (determinism property).
5. FOR ALL arguments of the declared parameter types, each Protocol_Package public function SHALL return a value without throwing an exception (totality property).
6. IF a Protocol_Package function cannot produce a value for an input, THEN THE Protocol_Package function SHALL return an error Result holding an Error_Code from the function's documented set and a human-readable message.
7. THE Protocol_Package entry module `src/index.ts` SHALL export only bindings from Source_Modules, with zero exports or re-exports from Test_Support_Modules.
8. THE Protocol_Test_Suite SHALL include a Purity_Test that scans every Source_Module under `packages/protocol/src/`.
9. IF a Source_Module contains a static import, a dynamic `import()` or an export-from whose module specifier does not start with `./`, THEN THE Purity_Test SHALL fail and name the file and the specifier.
10. IF a Source_Module contains a module specifier that starts with `node:`, THEN THE Purity_Test SHALL fail and name the file and the specifier.
11. IF a Source_Module uses `process`, `Buffer`, `Date`, `Math.random`, `setTimeout`, `setInterval` or `fetch` in code outside comments and string literals, THEN THE Purity_Test SHALL fail and name the file and the identifier.
12. THE Protocol_Package Source_Modules SHALL import and re-export only other Source_Modules, with zero imports of `*.test.ts` files and zero imports of Test_Support_Modules under `src/testing/`, because tsc compiles every file that an included file imports whatever the Build_Config excludes, and such an import would write Test_Support_Module code into the Build_Output.
13. IF a Source_Module contains a static import, a dynamic `import()` or an export-from whose module specifier, resolved relative to the importing file, points to a path under `packages/protocol/src/testing/` or to a `*.test.ts` file (written as a `.test.js` specifier under NodeNext rules), THEN THE Purity_Test SHALL fail and name the file and the specifier.

### Requirement 3: Decode the callback request

**User Story:** As the Haunted Bank developer, I want to turn the Gateway's form POST body into a checked Ussd_Request, so that the menu engine only sees well-formed requests.

#### Acceptance Criteria

1. THE Protocol_Package SHALL define the Ussd_Request type with the string fields `sessionId`, `serviceCode`, `phoneNumber`, `networkCode` and `text`, named exactly as the Africa's Talking callback fields.
2. WHEN the Request_Codec decodes a Form_Body that contains each Ussd_Request field exactly once with valid values, THE Request_Codec SHALL return an ok Result holding a Ussd_Request whose fields equal the decoded form values.
3. THE Request_Codec SHALL decode field names and values with the `application/x-www-form-urlencoded` rules, turning `+` into a space and percent-encoded UTF-8 bytes into characters.
4. WHEN the Form_Body contains a `text` field with an empty value, THE Request_Codec SHALL accept the empty string as the `text` value.
5. WHEN the Form_Body contains fields other than the five Ussd_Request fields, THE Request_Codec SHALL ignore the extra fields.
6. IF a Ussd_Request field is absent from the Form_Body, THEN THE Request_Codec SHALL return the error `missing_field` naming the absent field.
7. IF a Ussd_Request field appears more than once in the Form_Body, THEN THE Request_Codec SHALL return the error `duplicate_field` naming the repeated field.
8. IF the `sessionId` or `networkCode` value is empty, THEN THE Request_Codec SHALL return the error `empty_field` naming the empty field.
9. IF the `serviceCode` value is not a Service_Code, THEN THE Request_Codec SHALL return the error `invalid_service_code`.
10. IF the `phoneNumber` value is not an E164_Number, THEN THE Request_Codec SHALL return the error `invalid_phone_number`.
11. WHEN more than one field fails a check, THE Request_Codec SHALL report the first failing field in the order `sessionId`, `serviceCode`, `phoneNumber`, `networkCode`, `text`.
12. FOR ALL strings, including strings that contain Lone_Surrogates, THE Request_Codec SHALL return a Result from decoding without throwing an exception (never-throws property).

### Requirement 4: Encode the callback request

**User Story:** As the simulated phone developer, I want to build the form POST body from a Ussd_Request, so that the phone sends exactly what an Africa's Talking Gateway sends.

#### Acceptance Criteria

1. WHEN the Request_Codec encodes a Ussd_Request, THE Request_Codec SHALL produce a Form_Body containing each of the five fields exactly once, in the order `sessionId`, `serviceCode`, `phoneNumber`, `networkCode`, `text`.
2. THE Request_Codec SHALL encode field values with the `application/x-www-form-urlencoded` rules, so that `&`, `=`, `+`, `%`, spaces and non-ASCII characters in a Well_Formed_Text value decode back to the same value.
3. FOR ALL valid Ussd_Request values whose field values are Well_Formed_Text, including `sessionId`, `networkCode` and `text` values that contain `&`, `=`, `+`, `%`, spaces and non-ASCII characters, decoding the encoded Form_Body SHALL return an ok Result deep-equal to the original Ussd_Request (round-trip property). Values with Lone_Surrogates are excluded because the `application/x-www-form-urlencoded` rules replace each Lone_Surrogate with U+FFFD, and an HTTP body in UTF-8 cannot carry a Lone_Surrogate.
4. IF a Ussd_Request field value contains a Lone_Surrogate, THEN THE Request_Codec SHALL encode each Lone_Surrogate as U+FFFD, which appears as `%EF%BF%BD` in the Form_Body. Example: the `text` value `a\uD800b` decodes back as `a\uFFFDb`.
5. FOR ALL valid Ussd_Request values, including `sessionId`, `networkCode` and `text` values that contain Lone_Surrogates, decoding the encoded Form_Body SHALL return an ok Result deep-equal to the original Ussd_Request with each Lone_Surrogate replaced by U+FFFD (lone-surrogate replacement property).

### Requirement 5: Parse the text field

**User Story:** As the Haunted Bank developer, I want the `text` field split into the caller's Inputs, so that the menu engine can tell which step the caller is on.

#### Acceptance Criteria

1. WHEN the Text_Codec parses an empty Text_Field, THE Text_Codec SHALL return an empty list of Inputs.
2. WHEN the Text_Codec parses a non-empty Text_Field, THE Text_Codec SHALL return the substrings before, between and after the `*` delimiters, in order, including empty substrings. For example, `1*2*5000` gives `["1", "2", "5000"]` and `1**2` gives `["1", "", "2"]`.
3. FOR ALL non-empty Text_Field values, THE Text_Codec SHALL return a number of Inputs equal to the number of `*` characters plus one (count invariant).
4. FOR ALL Text_Field values, THE Text_Codec SHALL return Inputs that each contain zero `*` characters (delimiter invariant).

### Requirement 6: Serialize the text field

**User Story:** As the simulated phone developer, I want to join the caller's Inputs into a `text` field, so that each request carries the full input history in the Gateway's format.

#### Acceptance Criteria

1. WHEN the Text_Codec serializes a list of Inputs that each contain zero `*` characters, THE Text_Codec SHALL return an ok Result holding the Inputs joined with `*`, or the empty string for an empty list.
2. IF an Input in the list contains a `*` character, THEN THE Text_Codec SHALL return the error `input_contains_delimiter` with the index of the first such Input.
3. FOR ALL strings `t`, serializing the result of parsing `t` SHALL return an ok Result equal to `t` (round-trip property from text).
4. FOR ALL lists of non-empty Inputs that contain zero `*` characters, parsing the serialized Text_Field SHALL return a list equal to the original list (round-trip property from Inputs). The Inputs must be non-empty because `[""]` and `[]` both serialize to `""`.

### Requirement 7: Parse the CON/END reply

**User Story:** As the simulated phone developer, I want a strict parser for reply bodies, so that a malformed reply from any USSD_Service is reported as an error value instead of crashing the run.

#### Acceptance Criteria

1. THE Protocol_Package SHALL define the Ussd_Reply type with a `kind` of `"CON"` or `"END"` and a string `screenText`.
2. WHEN a Reply_Body begins with `CON `, THE Reply_Codec SHALL return an ok Result holding a Ussd_Reply with kind `CON` and Screen_Text equal to the rest of the Reply_Body, unchanged.
3. WHEN a Reply_Body begins with `END `, THE Reply_Codec SHALL return an ok Result holding a Ussd_Reply with kind `END` and Screen_Text equal to the rest of the Reply_Body, unchanged.
4. IF the Reply_Body is the empty string, THEN THE Reply_Codec SHALL return the error `empty_body`.
5. IF the Reply_Body begins with `CON` or `END` and the fourth character is absent or is not a U+0020 space, THEN THE Reply_Codec SHALL return the error `missing_space`. Examples: `CON`, `CONMenu`, `END\nBye`.
6. IF the Reply_Body is non-empty and does not begin with the uppercase characters `CON` or `END` at position 0, THEN THE Reply_Codec SHALL return the error `invalid_prefix`. Examples: `con Menu`, ` CON Menu`, a byte-order mark before `CON`, `Menu`.
7. FOR ALL strings `b`, THE Reply_Codec SHALL return either an ok Result or an error Result with one of `empty_body`, `missing_space` or `invalid_prefix`, without throwing an exception (never-throws property).
8. FOR ALL strings `b`, THE Reply_Codec SHALL return an ok Result exactly when `b` begins with `CON ` or `END ` (strictness property).

### Requirement 8: Format the CON/END reply

**User Story:** As the Haunted Bank developer, I want to format replies through the same codec the phone uses to parse them, so that the bank and the phone agree on the wire format.

#### Acceptance Criteria

1. WHEN the Reply_Codec formats a Ussd_Reply, THE Reply_Codec SHALL return the Reply_Kind, one U+0020 space and the Screen_Text, in that order.
2. FOR ALL Ussd_Reply values with any Screen_Text, parsing the formatted Reply_Body SHALL return an ok Result deep-equal to the original Ussd_Reply (round-trip property from reply).
3. FOR ALL strings `b` that the Reply_Codec parses to an ok Result, formatting the parsed Ussd_Reply SHALL return `b` (round-trip property from body).

### Requirement 9: Validate the HTTP reply

**User Story:** As the simulated phone developer, I want one check for a whole HTTP reply, so that every invalid reply from a USSD_Service under test is classified the same way.

#### Acceptance Criteria

1. THE Protocol_Package SHALL define the Http_Reply type with a numeric `status`, a `contentType` of string or null, and a string `body`.
2. WHEN an Http_Reply has an integer status from 200 to 299, a Media_Type of `text/plain` and a Reply_Body that the Reply_Codec parses, THE Response_Validator SHALL return an ok Result holding the parsed Ussd_Reply.
3. THE Response_Validator SHALL accept Content-Type values whose Media_Type is `text/plain`, including values with parameters or different letter case such as `text/plain; charset=utf-8` and `Text/Plain`.
4. IF the Http_Reply status is an integer from 500 to 599, THEN THE Response_Validator SHALL return the error `server_error`, whatever the body contains.
5. IF the Http_Reply status is not an integer from 200 to 299 and not an integer from 500 to 599, THEN THE Response_Validator SHALL return the error `unexpected_status`.
6. IF the Http_Reply `contentType` is null or has a Media_Type other than `text/plain`, THEN THE Response_Validator SHALL return the error `wrong_content_type`.
7. IF the Reply_Codec returns an error for the Http_Reply body, THEN THE Response_Validator SHALL return the same Error_Code as the Reply_Codec.
8. WHEN more than one check fails, THE Response_Validator SHALL report only the first failing check in the order status, content type, body.
9. FOR ALL Http_Reply values, including non-integer and NaN status values and any `contentType` string, THE Response_Validator SHALL return a Result without throwing an exception (never-throws property).
10. FOR ALL Http_Reply values, THE Response_Validator SHALL return an ok Result exactly when the status is an integer from 200 to 299, the Media_Type is `text/plain` and the body begins with `CON ` or `END ` (strictness property).

### Requirement 10: Count GSM-7 septets

**User Story:** As a Ghost Callers developer, I want one shared septet counter, so that the bank, the phone and the evidence package always agree on a screen's length.

#### Acceptance Criteria

1. WHEN the Screen_Meter measures a Screen_Text that is GSM7_Text, THE Screen_Meter SHALL report the encoding `gsm7` and a length equal to the Septet_Length.
2. THE Screen_Meter SHALL count each GSM7_Basic_Set character as 1 septet.
3. THE Screen_Meter SHALL count each GSM7_Extension_Set character (`{`, `}`, `[`, `]`, `~`, `\`, `|`, `^`, `€` and form feed U+000C) as 2 septets.
4. WHEN the Screen_Meter measures an empty Screen_Text, THE Screen_Meter SHALL report the encoding `gsm7` and a length of 0.
5. WHEN the Screen_Meter measures a Ussd_Reply, THE Screen_Meter SHALL measure only the Screen_Text, excluding the Reply_Prefix.
6. WHEN the Screen_Meter measures `NGN 5,000`, THE Screen_Meter SHALL report the encoding `gsm7` and a length of 9.
7. WHEN the Screen_Meter measures `{PIN}`, THE Screen_Meter SHALL report the encoding `gsm7` and a length of 7.
8. THE Protocol_Package SHALL export membership checks for the GSM7_Basic_Set and the GSM7_Extension_Set and a check that reports whether a string is GSM7_Text.
9. THE Protocol_Package SHALL define the GSM7_Basic_Set with exactly 127 code points and the GSM7_Extension_Set with exactly 10 code points.
10. THE Protocol_Package SHALL define the GSM7_Basic_Set and the GSM7_Extension_Set with zero shared code points.
11. THE Protocol_Package membership checks SHALL classify ESC U+001B and the backtick U+0060 as members of neither the GSM7_Basic_Set nor the GSM7_Extension_Set.
12. THE Protocol_Package membership checks SHALL classify LF U+000A and CR U+000D as members of the GSM7_Basic_Set.

### Requirement 11: Detect UCS-2 fallback

**User Story:** As a Ghost Callers developer, I want the meter to detect when a single non-GSM-7 character switches a screen to UCS-2, so that a `₦` or a smart quote leaking into a reply is measured against the smaller ceiling.

#### Acceptance Criteria

1. WHEN the Screen_Meter measures a Screen_Text that is UCS2_Text, THE Screen_Meter SHALL report the encoding `ucs2` and a length equal to the UTF16_Length of the whole Screen_Text.
2. WHEN the Screen_Meter measures UCS2_Text, THE Screen_Meter SHALL list the distinct code points outside the GSM7_Basic_Set and the GSM7_Extension_Set, in order of first occurrence.
3. WHEN the Screen_Meter measures GSM7_Text, THE Screen_Meter SHALL report an empty list of non-GSM-7 characters.
4. WHEN the Screen_Meter measures `₦5,000`, THE Screen_Meter SHALL report the encoding `ucs2`, a length of 6 and the non-GSM-7 characters `["₦"]`.
5. WHEN the Screen_Meter measures `Hi 👋`, THE Screen_Meter SHALL report the encoding `ucs2` and a length of 5, because the emoji takes 2 UTF-16 code units.
6. WHEN the Screen_Meter measures a Screen_Text whose only non-GSM-7 character is one of the Smart_Punctuation characters U+2018 `‘`, U+2019 `’`, U+201C `“`, U+201D `”`, U+2026 `…`, U+2013 `–` or U+2014 `—`, THE Screen_Meter SHALL report the encoding `ucs2` and list exactly that character as the non-GSM-7 characters. Example: `Sent…` gives `ucs2`, a length of 5 and `["…"]`.

### Requirement 12: Check the screen limit

**User Story:** As the evidence package developer, I want the meter to compare a screen with the right ceiling for its encoding, so that `over_length` evidence uses one boundary rule.

#### Acceptance Criteria

1. WHILE the Screen_Measurement encoding is `gsm7`, THE Screen_Meter SHALL use the `gsm7Septets` value of the Screen_Limits as the applicable limit.
2. WHILE the Screen_Measurement encoding is `ucs2`, THE Screen_Meter SHALL use the `ucs2Units` value of the Screen_Limits as the applicable limit.
3. WHEN the measured length is greater than the applicable limit, THE Screen_Meter SHALL set the over-limit flag to true.
4. WHEN the measured length is less than or equal to the applicable limit, THE Screen_Meter SHALL set the over-limit flag to false.
5. THE Screen_Meter SHALL include the applicable limit value in the Screen_Measurement.
6. WHEN the caller supplies no Screen_Limits, THE Screen_Meter SHALL use the default Screen_Limits of 182 septets and 80 UTF-16 code units.
7. WHEN the Screen_Meter measures GSM7_Text of exactly 182 septets with the default Screen_Limits, THE Screen_Meter SHALL set the over-limit flag to false.
8. WHEN the Screen_Meter measures GSM7_Text of 183 septets with the default Screen_Limits, THE Screen_Meter SHALL set the over-limit flag to true.

### Requirement 13: Screen meter correctness properties

**User Story:** As a Ghost Callers developer, I want property tests that pin down the meter, so that the GSM-7 count and the UCS-2 detector can't drift apart.

#### Acceptance Criteria

1. FOR ALL strings `s`, THE Screen_Meter SHALL report the encoding `gsm7` exactly when every code point of `s` belongs to the GSM7_Basic_Set or the GSM7_Extension_Set, and `ucs2` otherwise (GSM-7/UCS-2 agreement property).
2. FOR ALL GSM7_Text `s`, THE Screen_Meter SHALL report a length equal to the GSM7_Basic_Set character count plus twice the GSM7_Extension_Set character count, which is at least the code point count of `s` and at most twice that count (septet model property).
3. FOR ALL UCS2_Text `s`, THE Screen_Meter SHALL report a length equal to the UTF16_Length of `s` (UCS-2 length property).
4. FOR ALL GSM7_Text `a` and `b`, THE Screen_Meter SHALL report a length for `a` followed by `b` equal to the sum of the lengths of `a` and `b` (additivity property).
5. FOR ALL GSM7_Text `a` and any code point `c` outside both GSM-7 sets, THE Screen_Meter SHALL report the encoding `ucs2` for `a` followed by `c`, with a length equal to the UTF16_Length of `a` plus the UTF16_Length of `c` (one-character fallback property).
6. FOR ALL strings `s` and valid Screen_Limits, THE Screen_Meter SHALL set the over-limit flag to true exactly when the reported length is greater than the reported applicable limit (limit property).

### Requirement 14: Protocol configuration

**User Story:** As a persona author, I want the screen limits and timings to be configuration with documented defaults, so that each simulated network can use its own values.

#### Acceptance Criteria

1. THE Protocol_Package SHALL export a default Protocol_Config with `gsm7Septets` 182, `ucs2Units` 80, `replyDeadlineMs` 10000 and `sessionLifetimeMs` 180000.
2. THE Protocol_Package SHALL mark the default `sessionLifetimeMs` as an assumption in exported configuration metadata, so that every surface that shows the value can label the value as an assumption.
3. WHEN the Config_Resolver receives a partial set of overrides, THE Config_Resolver SHALL return an ok Result holding a Protocol_Config with each overridden value and the default for each value not overridden.
4. IF an override value is not a positive integer, THEN THE Config_Resolver SHALL return the error `invalid_config` naming the field.
5. THE Screen_Meter and the Timing_Check SHALL take every limit and timing value from a Protocol_Config or Screen_Limits argument.
6. THE Protocol_Package SHALL define the default Screen_Limits values, 182 septets and 80 UTF-16 code units, in exactly one place in the Source_Modules.
7. THE default Protocol_Config SHALL derive `gsm7Septets` and `ucs2Units` from the default Screen_Limits, so that the default Protocol_Config and the default Screen_Limits hold equal screen ceilings.
8. WHEN more than one override value is invalid, THE Config_Resolver SHALL return the error `invalid_config` naming the first invalid field in the order `gsm7Septets`, `ucs2Units`, `replyDeadlineMs`, `sessionLifetimeMs`.

### Requirement 15: Timing checks

**User Story:** As the simulated phone developer, I want shared boundary rules for the reply deadline and the session lifetime, so that `slow_reply` and `session_timeout` evidence use the same comparison everywhere.

#### Acceptance Criteria

1. WHEN the Timing_Check compares a reply duration in milliseconds with a Protocol_Config, THE Timing_Check SHALL report the reply as late when the duration is greater than `replyDeadlineMs`, and on time when the duration is less than or equal to `replyDeadlineMs`.
2. WHEN the Timing_Check compares an elapsed session time in milliseconds with a Protocol_Config, THE Timing_Check SHALL report the session as expired when the elapsed time is greater than `sessionLifetimeMs`, and alive when the elapsed time is less than or equal to `sessionLifetimeMs`.
3. IF a duration passed to the Timing_Check is negative, infinite or NaN, THEN THE Timing_Check SHALL return the error `invalid_duration`.
4. WHEN the Timing_Check compares a reply duration of exactly 10000 ms with the default Protocol_Config, THE Timing_Check SHALL report the reply as on time.

### Requirement 16: Classify back and exit inputs

**User Story:** As the simulated phone developer, I want to know when an Input is the back or exit key, so that the caller loop and the evidence package treat `0` and `00` the same way.

#### Acceptance Criteria

1. WHEN the Back_Detector classifies an Input that is exactly `0`, THE Back_Detector SHALL report `back`.
2. WHEN the Back_Detector classifies an Input that is exactly `00`, THE Back_Detector SHALL report `exit`.
3. WHEN the Back_Detector classifies any other Input, THE Back_Detector SHALL report `none`. Examples: the empty string, ` 0`, `0 `, `000`, `01`.
4. FOR ALL strings other than `0` and `00`, THE Back_Detector SHALL report `none` (exact-match property).

### Requirement 17: Detect a way back on a screen

**User Story:** As the evidence package developer, I want to know whether a screen offers `0` or `00`, so that `no_way_back` is recorded only when the screen offers neither key. The detector errs toward finding a way back, so an ambiguous screen produces a missed measurement rather than a false receipt.

#### Acceptance Criteria

1. WHEN a Screen_Text contains a Way_Back_Key equal to `0`, THE Back_Detector SHALL report that the screen offers back.
2. WHEN a Screen_Text contains a Way_Back_Key equal to `00`, THE Back_Detector SHALL report that the screen offers exit.
3. WHEN a Screen_Text contains no Way_Back_Key, THE Back_Detector SHALL report that the screen offers no way back.
4. WHEN the Back_Detector checks `1. Send\n0. Back`, `00:Main menu`, `98.More 0.Back` or `Press 0 to go back`, THE Back_Detector SHALL report a way back.
5. WHEN the Back_Detector checks `NGN 0.00`, `NGN 5,000`, `Acct 0012345678`, `10. Help` or `Code A0B`, THE Back_Detector SHALL report no way back.
6. FOR ALL Screen_Text `s` and labels `l` whose first character is a letter, THE Back_Detector SHALL report back for `s` followed by `\n0. ` and `l`, and exit for `s` followed by `\n00. ` and `l` (added-option property).
7. FOR ALL Screen_Text that contains zero `0` characters, THE Back_Detector SHALL report no way back (no-zero property).

### Requirement 18: Property-based test suite

**User Story:** As a Ghost Callers developer, I want the protocol properties checked with fast-check on every test run, so that parser, codec and meter bugs are caught before any caller dials.

#### Acceptance Criteria

1. THE Protocol_Test_Suite SHALL check each FOR ALL criterion in this document with a fast-check property that runs at least 100 generated cases.
2. THE Protocol_Test_Suite SHALL run offline, with zero network access and zero LLM calls.
3. WHEN a property fails, THE Protocol_Test_Suite SHALL report the fast-check seed and the shrunk counterexample, so that the failure can be replayed.
4. THE Protocol_Test_Suite string generators SHALL produce GSM7_Text that contains GSM7_Extension_Set characters, full-Unicode text with characters outside the Basic Multilingual Plane, and text with Lone_Surrogates.
5. THE Protocol_Test_Suite generators and fixtures SHALL draw every `phoneNumber` value from the synthetic range `+2348000000001` to `+2348000000099`.
6. THE Protocol_Test_Suite fixtures SHALL use a placeholder `networkCode` instead of a real operator's code.
7. WHEN `pnpm vitest run packages/protocol` runs from the repository root, THE Protocol_Test_Suite SHALL complete with zero failing tests.
8. THE Protocol_Test_Suite SHALL check the never-throws criteria 3.12 (Request_Codec decode, `decodeRequest`), 7.7 (Reply_Codec parse, `parseReply`) and 9.9 (Response_Validator, `validateResponse`) each with a dedicated fast-check property of at least 100 generated cases. A property shared across functions, such as the totality property for criterion 2.5, does not count toward criteria 3.12, 7.7 or 9.9.
9. THE Protocol_Test_Suite never-throws properties for `decodeRequest`, `parseReply` and `validateResponse` SHALL generate arbitrary strings that include Lone_Surrogates and characters outside the Basic Multilingual Plane, used as the Form_Body, the Reply_Body, and the Http_Reply `body` and `contentType` respectively, with `validateResponse` status values that include non-integers and NaN.
10. THE Protocol_Test_Suite SHALL keep the shared fast-check generators in Test_Support_Modules under `packages/protocol/src/testing/`.

### Requirement 19: Error messages without input values

**User Story:** As a Ghost Callers maintainer, I want error messages that name only what failed, so that content from a USSD_Service under test cannot reach logs, reports or the committed eval run JSON through an error value.

#### Acceptance Criteria

1. THE Protocol_Package SHALL compose each error message from fixed text that names only the failing field, the failing Input index or the failing check.
2. THE Protocol_Package SHALL return error messages that contain zero input values, where input values include form field values, Form_Bodies, Inputs, Reply_Bodies, Http_Reply `status` values, Content-Type values, override values and durations.
3. FOR ALL failing calls to Protocol_Package functions whose arguments carry an Echo_Marker in a form field value, a Form_Body, an Input, a Reply_Body, an Http_Reply `status`, a Content-Type value, an override value or a duration, THE Protocol_Package SHALL return an error message that contains zero occurrences of the Echo_Marker (no-echo property).
