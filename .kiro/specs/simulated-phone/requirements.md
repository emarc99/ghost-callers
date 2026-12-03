# Requirements Document

## Introduction

`@ghost-callers/phone` (folder `packages/phone`) is the simulated feature phone of Ghost Callers. It plays the part of the gateway and the handset: it sends the Africa's Talking USSD callback requests, models a weak network and a human who reads and types slowly, keeps a session clock, and records one measured Step_Record for every step. The evidence package later turns those records into evidence ids, so this package measures and never judges.

The package depends only on `@ghost-callers/protocol` and reuses its request, reply, text, screen, back-detection, timing and HTTP-validation functions instead of redefining them. The simulator core is pure. Time is simulated, randomness comes from a seeded PRNG, and the only code that touches the network is one thin fetch-based adapter module. Offline tests never call that adapter with a real `fetch`. The protocol rules come from `.kiro/steering/ussd-protocol.md`, which is authoritative where this document and the steering file differ.

Decisions made while writing these requirements, for review:

- Keypress time is configured in seconds (`keypressSeconds`, for example 1.2 for Mama Ngozi) and reading speed in words per minute. Every recorded duration is an integer number of milliseconds, so records stay plain JSON and compare exactly.
- The session clock is per session. A redial is a new session, so `elapsedSessionMs` restarts at 0 and `redialCount` increases by 1.
- A drop happens on the reply path. The request reaches the USSD_Service and the service processes it, but the reply is lost. This is what makes a double debit after a redial possible and measurable.
- `networkMs` (the simulated network round trip) is recorded next to `serverMs`, so every `elapsedSessionMs` value can be explained as the sum of its parts.
- `menuDepth` is the number of steps taken in the current session up to and including this step (the dial step has depth 1). It counts screens passed through, not the position in the menu tree, because the phone cannot see the menu tree.
- Large-text mode (the partially sighted persona) wraps the screen at a smaller number of characters per line, groups lines into pages, and charges a scroll overhead for every page after the first.
- The phone validates that `phoneNumber` is in the synthetic range `+2348000000001` to `+2348000000099`. The protocol package checks only the E.164 shape, and the data policy in `security.md` belongs to the phone, which is the sender.
- The built-in profile numbers are assumptions, not measurements of any real operator, and are labelled as such wherever they are shown. A profile's `networkCode` is a placeholder and never a real operator's code.
- The Gateway_Adapter must not be used by the hosted web app, because that would let a request choose the target URL (`security.md`, SSRF). It exists for the CLI, CI and the MCP server.

Out of scope: personas, the observe-decide-act loop and the LLM client (`packages/callers`), evidence ids and the guard (`packages/evidence`, `packages/guard`), the Haunted Bank and its ledger, and the web UI. Reading the bank's ledger to prove `double_charge` is done by the caller engine and the evidence package. This package only makes the redial and the drop happen and records them.

## Glossary

- **Phone_Package**: the workspace package `@ghost-callers/phone` in `packages/phone`.
- **Phone_Test_Suite**: the Vitest and fast-check tests in `packages/phone/src/*.test.ts`, together with the shared generators and stubs in `packages/phone/src/testing/`.
- **Core_Module**: a file under `packages/phone/src/` that is neither a `*.test.ts` file, nor under `src/testing/`, nor the Adapter_Module.
- **Adapter_Module**: the single file `packages/phone/src/gateway.ts`, the only file in the Phone_Package that references `fetch`.
- **Protocol_Package**: the workspace package `@ghost-callers/protocol`.
- **Ussd_Request**: the protocol type with the fields `sessionId`, `serviceCode`, `phoneNumber`, `networkCode` and `text`.
- **Ussd_Reply**: the protocol type with a `kind` (`CON` or `END`) and a `screenText`.
- **Http_Reply**: the protocol type with `status`, `contentType` and `body`.
- **Screen_Measurement**: the protocol type that holds the encoding (`gsm7` or `ucs2`), the length, the limit, the over-limit flag and the non-GSM-7 characters of one screen.
- **Way_Back**: the protocol type that reports whether a screen offers the back key `0`, the exit key `00`, or either.
- **Protocol_Config**: the protocol type that holds the screen limits, `replyDeadlineMs` and `sessionLifetimeMs` (default 180000).
- **Result**: the protocol's discriminated union `{ ok: true, value }` or `{ ok: false, error }`. Every Phone_Package function that can fail returns a Result.
- **Error_Value**: the protocol's plain-data error with a stable `code`, a fixed `message`, and optional `field`. An Error_Value message names only the failing field or check and never repeats a supplied value.
- **Prng**: the seeded pseudo-random number generator of the Phone_Package. The Prng holds its whole state as plain data.
- **Seed**: a 32-bit unsigned integer that fully determines the sequence a Prng produces.
- **Draw**: one number in the range from 0 up to but not including 1 that a Prng produces.
- **Network_Profile**: a named configuration of one simulated network. It holds `name`, `networkCode` (a placeholder), `latencyMs` (base round-trip time), `jitterMs` (largest random deviation from `latencyMs`) and `dropProbability` (the chance per step that the reply is lost, from 0 to 1).
- **Built_In_Profiles**: the three Network_Profiles `2G-Weak`, `2G-Rural` and `3G-Urban`.
- **Human_Profile**: a named configuration of one simulated person's body. It holds `readingWpm`, `keypressSeconds` and an optional Large_Text_Mode.
- **Large_Text_Mode**: a Human_Profile option with `charsPerLine`, `linesPerPage` and `scrollSeconds`.
- **Word_Count**: the number of substrings of a Screen_Text separated by one or more whitespace characters, ignoring empty substrings.
- **Page_Count**: the number of pages a Screen_Text occupies in Large_Text_Mode, which is at least 1. The lines come from wrapping each `\n`-separated line at `charsPerLine` characters, breaking at spaces and splitting a word longer than `charsPerLine`. Page_Count is the number of lines divided by `linesPerPage`, rounded up.
- **Read_Type_Time**: the simulated milliseconds a person spends reading the previous screen and typing the next Input. It is the Reading_Time plus the Typing_Time plus the Scroll_Overhead.
- **Reading_Time**: Word_Count of the previous screen divided by `readingWpm`, in milliseconds, rounded to the nearest integer.
- **Typing_Time**: `keypressSeconds` times the number of characters in the Input, in milliseconds, rounded to the nearest integer.
- **Scroll_Overhead**: in Large_Text_Mode, `scrollSeconds` times (Page_Count of the previous screen minus 1), in milliseconds, rounded to the nearest integer. Without Large_Text_Mode, 0.
- **Phone_Config**: the full configuration of one simulated phone: `seed`, `phoneNumber`, `serviceCode`, a Network_Profile, a Human_Profile and a Protocol_Config.
- **Gateway**: the interface through which the simulator delivers a Ussd_Request to a USSD_Service. A Gateway returns a Result holding a Gateway_Response, or an Error_Value.
- **Gateway_Response**: a value with an Http_Reply and `serverMs`, the measured milliseconds the USSD_Service took to answer.
- **USSD_Service**: the HTTP handler behind a callback URL, for example Haunted Bank `*919#`.
- **Session_Simulator**: the Core_Module component that runs one phone's sessions against a Gateway.
- **Session_State**: an immutable plain-data value holding the Phone_Config, the Prng state, the current `sessionId`, the Inputs sent in the current session, `redialCount`, `elapsedSessionMs`, the last screen text and the session status.
- **Session_Status**: one of `open` (the last reply was `CON`), `ended` (the last reply was `END`), `dropped` (the last reply was lost), `expired` (the session outlived `sessionLifetimeMs`) or `failed` (the Gateway returned an Error_Value or the Http_Reply was invalid).
- **Step_Record**: the plain-data record of one step, described in Requirement 5.
- **Gateway_Adapter**: the component in the Adapter_Module that implements Gateway with an injected `fetch`.
- **Stub_Gateway**: a Gateway used by the Phone_Test_Suite that returns scripted Gateway_Responses and never touches the network.

## Requirements

### Requirement 1: Package setup and purity

**User Story:** As a Ghost Callers developer, I want the phone package to depend only on the protocol package and keep its core pure, so that every simulated run can be replayed exactly and the browser demo can import it.

#### Acceptance Criteria

1. THE Phone_Package SHALL declare the name `@ghost-callers/phone`, `"type": "module"` and a single workspace dependency, `"@ghost-callers/protocol": "workspace:*"`.
2. THE Phone_Package SHALL expose its public API from `packages/phone/src/index.ts`, with no export from `src/testing/`.
3. THE Core_Module files SHALL use only ECMAScript built-ins and Protocol_Package imports, with no Node API, no clock, no timer, no `Math.random`, no `fetch` and no environment variable.
4. THE Phone_Package SHALL read limits and timings (screen limits, session lifetime, latency, jitter, drop probability, reading speed, keypress time, scroll time) only from a Phone_Config, with the default values defined in one place each.
5. THE Phone_Package SHALL define a `typecheck` script that runs `tsc --noEmit` and a `build` script that runs `tsc -p tsconfig.build.json`.

### Requirement 2: Seeded PRNG

**User Story:** As a developer replaying an eval run, I want all simulated randomness to come from a seed, so that the same run can be repeated bit for bit.

#### Acceptance Criteria

1. WHEN a Prng is created from a Seed, THE Prng SHALL produce a sequence of Draws that depends only on that Seed.
2. WHEN the Prng produces a Draw, THE Prng SHALL return the Draw together with the next Prng state, and SHALL leave the earlier Prng state unchanged.
3. IF the Seed is not an integer from 0 to 4294967295, THEN THE Prng SHALL return the error `invalid_seed` with `field` set to `seed`.
4. FOR ALL Seeds, THE Prng SHALL produce Draws in the range from 0 up to but not including 1.
5. FOR ALL Seeds and all counts `n` from 0 to 200, two Prngs created from the same Seed SHALL produce deep-equal sequences of `n` Draws (reproducibility property).
6. THE Prng state SHALL be plain JSON data that survives `JSON.parse(JSON.stringify(state))` unchanged, so a Session_State can be written to a committed run file.

### Requirement 3: Network profiles

**User Story:** As a persona author, I want named network profiles with latency and drop settings, so that a trader on a weak 2G line behaves differently from a user on 3G.

#### Acceptance Criteria

1. THE Phone_Package SHALL provide the Built_In_Profiles `2G-Weak`, `2G-Rural` and `3G-Urban` as data, with values such that `2G-Rural` has the highest `latencyMs` and the highest `dropProbability`, `2G-Weak` has a `latencyMs` and a `dropProbability` between those of `2G-Rural` and `3G-Urban`, and `3G-Urban` has the lowest `latencyMs` and the lowest `dropProbability`.
2. THE Phone_Package SHALL mark every Built_In_Profiles value as an assumption in its metadata, and SHALL give each Built_In_Profile a placeholder `networkCode` that is not a real operator's code.
3. WHEN the Phone_Package resolves a Network_Profile, THE Phone_Package SHALL accept a profile whose `latencyMs` and `jitterMs` are non-negative integers, whose `dropProbability` is a number from 0 to 1, and whose `networkCode` is a non-empty string.
4. IF a Network_Profile field fails the check in criterion 3, THEN THE Phone_Package SHALL return the error `invalid_network_profile` with `field` naming the first failing field in the order `name`, `networkCode`, `latencyMs`, `jitterMs`, `dropProbability`.
5. WHEN the simulator needs the network round trip for one step, THE Session_Simulator SHALL compute `networkMs` as `latencyMs` plus a deviation between `-jitterMs` and `+jitterMs` taken from one Draw, rounded to an integer and not less than 0.
6. WHEN the simulator decides whether the reply of one step is lost, THE Session_Simulator SHALL use one Draw and SHALL mark the step as dropped exactly when the Draw is less than `dropProbability`.
7. WHERE a Network_Profile has `dropProbability` 0, THE Session_Simulator SHALL never mark a step as dropped.
8. WHERE a Network_Profile has `dropProbability` 1, THE Session_Simulator SHALL mark every step as dropped.

### Requirement 4: Human timing model

**User Story:** As a persona author, I want a timing model for how fast a person reads and types, including large-text scrolling, so that slow readers and partially sighted users consume the session lifetime realistically.

#### Acceptance Criteria

1. WHEN the timing model computes Reading_Time, THE Phone_Package SHALL return Word_Count of the previous screen times 60000 divided by `readingWpm`, rounded to the nearest integer.
2. WHEN the timing model computes Typing_Time, THE Phone_Package SHALL return `keypressSeconds` times 1000 times the number of characters in the Input, rounded to the nearest integer.
3. WHERE a Human_Profile has Large_Text_Mode, THE Phone_Package SHALL compute Scroll_Overhead as `scrollSeconds` times 1000 times (Page_Count minus 1), rounded to the nearest integer.
4. WHERE a Human_Profile has no Large_Text_Mode, THE Phone_Package SHALL compute Scroll_Overhead as 0.
5. WHEN the timing model computes Read_Type_Time, THE Phone_Package SHALL return the sum of Reading_Time, Typing_Time and Scroll_Overhead.
6. IF a Human_Profile has a `readingWpm` that is not a positive number, a `keypressSeconds` or `scrollSeconds` that is negative or not finite, or a `charsPerLine` or `linesPerPage` that is not a positive integer, THEN THE Phone_Package SHALL return the error `invalid_human_profile` with `field` naming the first failing field.
7. FOR ALL valid Human_Profiles and all screen texts, THE Phone_Package SHALL return a Read_Type_Time that is a non-negative integer.
8. FOR ALL valid Human_Profiles with Large_Text_Mode and all screen texts, THE Phone_Package SHALL return a Read_Type_Time that is greater than or equal to the Read_Type_Time of the same Human_Profile without Large_Text_Mode (scroll overhead monotonicity property).

### Requirement 5: Session simulator and step records

**User Story:** As the evidence package, I want every step of a simulated session recorded with its measurements, so that a measurement can back each reported failure.

#### Acceptance Criteria

1. WHEN a Phone_Config is supplied, THE Session_Simulator SHALL validate it and return a Session_State with `redialCount` 0, or the first Error_Value found. The validation covers the Seed, the Network_Profile, the Human_Profile, the Protocol_Config (through `resolveConfig`) and the `serviceCode` and `phoneNumber` (through `decodeRequest`).
2. IF the `phoneNumber` in a Phone_Config is outside the range `+2348000000001` to `+2348000000099`, THEN THE Session_Simulator SHALL return the error `invalid_msisdn` with `field` set to `phoneNumber`.
3. WHEN the Session_Simulator dials, THE Session_Simulator SHALL start a new session with a new `sessionId` and send a Ussd_Request with an empty `text` and the `networkCode` of the Network_Profile.
4. WHEN the Session_Simulator sends an Input in an open session, THE Session_Simulator SHALL send a Ussd_Request whose `text` is the Inputs of the current session serialized with the protocol's `serializeText`, and SHALL use the same `sessionId` as the dial step.
5. WHEN the Gateway returns a Gateway_Response, THE Session_Simulator SHALL validate its Http_Reply with the protocol's `validateResponse`, and SHALL measure the screen with `measureReply` and detect the way back with `detectWayBack`.
6. WHEN a step finishes, THE Session_Simulator SHALL return a new Session_State and a Step_Record with these fields: `stepIndex`, `sessionId`, `input`, `screenText`, `replyKind`, `screen` (a Screen_Measurement), `serverMs`, `networkMs`, `simulatedReadTypeMs`, `elapsedSessionMs`, `replyLate` (from `checkReplyDeadline` on `serverMs`), `dropped`, `wayBack` (a Way_Back), `menuDepth`, `redialCount` and `status` (the Session_Status after the step).
7. THE Session_Simulator SHALL set `menuDepth` of a Step_Record to the number of steps taken in the current session up to and including that step.
8. THE Step_Record SHALL be plain JSON data that survives `JSON.parse(JSON.stringify(record))` unchanged, with no `undefined`, `NaN` or function values.
9. IF the Input contains a `*` character, THEN THE Session_Simulator SHALL return the protocol error `input_contains_delimiter` and SHALL leave the Session_State unchanged.
10. IF the session status is not `open` when an Input is sent, THEN THE Session_Simulator SHALL return the error `session_closed` and SHALL leave the Session_State unchanged.
11. IF the Gateway returns an Error_Value, or `validateResponse` returns an error, THEN THE Session_Simulator SHALL record the step with the status `failed` and an `error` field holding the Error_Value, and SHALL close the session.
12. WHEN a reply has the kind `END`, THE Session_Simulator SHALL record the step with the status `ended` and close the session.

### Requirement 6: Session clock, drops, expiry and redial

**User Story:** As a developer testing session timeouts and double charges, I want a cumulative session clock, dropped replies and redials simulated, so that `session_timeout`, `slow_reply` and `double_charge` situations can happen and be measured.

#### Acceptance Criteria

1. WHEN a step is sent, THE Session_Simulator SHALL set `simulatedReadTypeMs` to the Read_Type_Time of the Input and the previous screen, and SHALL set it to 0 for a dial step.
2. WHEN a step is sent and its reply is received, THE Session_Simulator SHALL set `elapsedSessionMs` to the previous `elapsedSessionMs` plus `simulatedReadTypeMs`, `networkMs` and `serverMs`.
3. WHEN the Prng is used for a step, THE Session_Simulator SHALL take the Draw for `networkMs` first and the Draw for the drop decision second, so that the sequence of Draws a run uses is fixed.
4. WHEN a step is dropped, THE Session_Simulator SHALL deliver the Ussd_Request to the Gateway, discard the reply, record an empty `screenText`, set the status to `dropped` and close the session.
5. WHEN `elapsedSessionMs` plus `simulatedReadTypeMs` of an Input already exceeds `sessionLifetimeMs` before the request is sent, THE Session_Simulator SHALL record the step with the status `expired`, `serverMs` 0 and `networkMs` 0 without calling the Gateway, and SHALL close the session.
6. WHEN the `elapsedSessionMs` of a step with a received reply exceeds `sessionLifetimeMs` according to `checkSessionLifetime`, THE Session_Simulator SHALL record the step with the status `expired` and close the session.
7. WHEN the Session_Simulator redials, THE Session_Simulator SHALL start a new session with a new `sessionId` and an empty `text`, set `elapsedSessionMs` to 0 and increase `redialCount` by 1.
8. WHILE a session is open, THE Session_Simulator SHALL keep `sessionId` constant across its steps, and WHEN the Session_Simulator redials, THE Session_Simulator SHALL use a `sessionId` that differs from every earlier `sessionId` of the same Session_State.
9. FOR ALL valid Phone_Configs, Input scripts and Stub_Gateway responses, the `elapsedSessionMs` values of the Step_Records within one session SHALL be non-decreasing in step order, and each equals the previous value plus `simulatedReadTypeMs`, `networkMs` and `serverMs` of the step (monotonic session clock property).
10. FOR ALL valid Phone_Configs, Input scripts and Stub_Gateway responses, running the script twice from the same Phone_Config and the same Seed SHALL produce deep-equal lists of Step_Records and deep-equal final Session_States (deterministic replay property).

### Requirement 7: Gateway adapter

**User Story:** As a developer pointing Ghost Callers at a real callback URL, I want a thin fetch-based gateway, so that the same simulator runs against any Africa's Talking-compatible service from the CLI, CI or MCP server.

#### Acceptance Criteria

1. WHEN a Gateway_Adapter is created with a callback URL, an injected `fetch` function, an injected millisecond clock and a `timeoutMs`, THE Gateway_Adapter SHALL return a Gateway, or the error `invalid_url` with `field` set to `url` when the URL is not an absolute `http:` or `https:` URL.
2. WHEN the Gateway_Adapter sends a Ussd_Request, THE Gateway_Adapter SHALL POST the protocol's `encodeRequest` form body to the callback URL with the header `Content-Type: application/x-www-form-urlencoded`.
3. WHEN the service answers, THE Gateway_Adapter SHALL return a Gateway_Response whose Http_Reply holds the response `status`, the `Content-Type` header value or null, and the body text, and whose `serverMs` is the difference of the injected clock before and after the request, as a non-negative integer.
4. IF the request fails to connect, THEN THE Gateway_Adapter SHALL return the error `unreachable`.
5. IF the request is not answered within `timeoutMs`, THEN THE Gateway_Adapter SHALL return the error `timeout`.
6. WHEN the service answers with a non-2xx status or an invalid body, THE Gateway_Adapter SHALL return the Gateway_Response unchanged and SHALL leave validation to the Session_Simulator, so that a slow or broken reply is measured and not hidden.
7. THE Gateway_Adapter SHALL build its Error_Value messages from fixed text that never contains the URL, a header, a body or the thrown error's message.
8. THE Gateway_Adapter SHALL take the callback URL only as a creation argument and SHALL read no environment variable, request field or configuration file.
9. THE Phone_Test_Suite SHALL exercise the Gateway_Adapter only with an injected `fetch` stub, and SHALL exercise the Session_Simulator only with Stub_Gateways, so that no offline test touches the network.
