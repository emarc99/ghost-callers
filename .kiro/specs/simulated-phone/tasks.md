# Implementation Plan: Simulated Phone

## Overview

Build `@ghost-callers/phone` (`packages/phone`) bottom-up: package scaffold, the pure timing layer (PRNG, network, human), config validation, the session simulator with its stub gateway, then the fetch-based gateway adapter behind the `./gateway` subpath. All code is TypeScript (ESM, `NodeNext`, `.js` import extensions, `import type` for type-only symbols). The package depends only on `@ghost-callers/protocol` and reuses its functions instead of re-implementing them. Run tests with `pnpm vitest run packages/phone`, never in watch mode.

Required property tests cover the core invariants only: network and human timing (Properties 4, 6), step status mapping (Property 12), the monotonic session clock (Property 14) and deterministic seeded replay (Property 15). The other design properties are optional (`*`) sub-tasks or are folded into example tests.

## Tasks

- [x] 1. Scaffold the `packages/phone` package
  - Create `packages/phone/package.json` as in the design: name `@ghost-callers/phone`, `"type": "module"`, `"private": true`, `exports` for `"."` (`./src/index.ts`) and `"./gateway"` (`./src/gateway.ts`), each with conditions in the order `@ghost-callers/source` → `types` (`dist/*.d.ts`) → `default` (`dist/*.js`); scripts `"typecheck": "tsc --noEmit"` and `"build": "tsc -p tsconfig.build.json"`; the single dependency `"@ghost-callers/protocol": "workspace:*"`
  - No external dependency is needed, so the `catalog:` block stays unchanged; `vitest` and `fast-check` come from the root devDependencies
  - Create `tsconfig.json` (extends `../../tsconfig.base.json`, `include: ["src"]`, `noEmit: true`) and `tsconfig.build.json` (`noEmit: false`, `rootDir: "src"`, `outDir: "dist"`, excludes `src/**/*.test.ts` and `src/testing/**`, `customConditions: []`), mirroring `packages/protocol`
  - Create a placeholder `src/index.ts` (`export {};`) so typecheck has an input; task 4.1 fills it in
  - Run `pnpm install` so the workspace links the new package
  - _Requirements: 1.1, 1.2, 1.5_

- [x] 2. Build the pure timing layer
  - [x] 2.1 Write the seeded PRNG in `src/prng.ts`
    - `Prng` (`{ state: number }`), `createPrng(seed)` returning `invalid_seed` with `field: "seed"` for anything but an integer from 0 to 4294967295, and `nextDraw(prng)` using the mulberry32 step from the design, returning `{ draw, next }` without mutating its input
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.6_

  - [x] 2.2 Write network profiles in `src/network.ts`
    - `NetworkProfile`, frozen `BUILT_IN_NETWORK_PROFILES` with the design values (`2G-Rural` 2200/900/0.15, `2G-Weak` 1200/500/0.07, `3G-Urban` 350/120/0.01; placeholder codes `GHOST-2GR`, `GHOST-2GW`, `GHOST-3GU`) and `BUILT_IN_NETWORK_PROFILE_METADATA` marking them as assumptions with placeholder codes
    - `resolveNetworkProfile` checking `name`, `networkCode`, `latencyMs`, `jitterMs`, `dropProbability` in that order and returning `invalid_network_profile` naming the first bad field
    - `computeNetworkMs(profile, draw)` = `Math.max(0, Math.round(latencyMs + (2 * draw - 1) * jitterMs))` and `computeDropped(profile, draw)` = `draw < dropProbability`
    - _Requirements: 1.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

  - [x] 2.3 Write the human timing model in `src/human.ts`
    - `HumanProfile`, `LargeTextMode`, `resolveHumanProfile` checking `readingWpm`, `keypressSeconds`, `charsPerLine`, `linesPerPage`, `scrollSeconds` in that order (the last three only when `largeTextMode` is present) and returning `invalid_human_profile` naming the first bad field
    - `wordCount`, `pageCount` (split on `\n`, wrap at `charsPerLine` breaking at spaces, split over-long words, `Math.ceil(lines / linesPerPage)`, at least 1), `readingTime`, `typingTime`, `scrollOverhead`, `readTypeTime`, all with `Math.round` exactly as in the design
    - _Requirements: 1.4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

  - [x] 2.4 Write the timing-layer generators in `src/testing/arbitraries.ts`
    - `arbSeed`, `arbValidNetworkProfile` (including `dropProbability` 0 and 1), `arbDraw`, `arbValidHumanProfile` (with and without `largeTextMode`), `arbScreenText` (multi-line, long words, empty), `arbInput` (never containing `*`)
    - Never imported by runtime source
    - _Requirements: 7.9_

  - [x] 2.5 Write unit tests for the timing layer
    - `prng.test.ts`: a fixed seed gives a known first draw; `-1`, `1.5`, `2 ** 32`, `NaN` give `invalid_seed`; the state survives a JSON round trip
    - `network.test.ts`: built-in ordering (`2G-Rural` highest latency and drop, `2G-Weak` between, `3G-Urban` lowest) and metadata; one broken field per position names that field (folds Property 3)
    - `human.test.ts`: `wordCount` on blank and multi-space text; `pageCount` on an empty screen, an exact page boundary and a word longer than `charsPerLine`; one broken field per position names that field (folds Property 5)
    - _Requirements: 2.3, 2.6, 3.1, 3.2, 3.4, 4.3, 4.6_

  - [x] 2.6 Write property test for network timing and drop decisions
    - **Property 4: Simulated network timing and drop decisions follow the profile**
    - In `network.test.ts`, tagged `// Feature: simulated-phone, Property 4: ...`; `networkMs` is a non-negative integer within `[max(0, latencyMs - jitterMs), latencyMs + jitterMs]` and equals the formula; dropped exactly when `draw < dropProbability`; `dropProbability` 0 never drops and 1 always drops
    - **Validates: Requirements 3.5, 3.6, 3.7, 3.8**

  - [x] 2.7 Write property test for Read_Type_Time
    - **Property 6: Read_Type_Time matches the timing formula and is never negative**
    - In `human.test.ts`, tagged `// Feature: simulated-phone, Property 6: ...`; `readTypeTime` equals `readingTime + typingTime + scrollOverhead`, `scrollOverhead` is 0 without `largeTextMode`, and the result is a non-negative integer
    - **Validates: Requirements 4.1, 4.2, 4.3, 4.4, 4.5, 4.7**

  - [x] 2.8 Write property test for seeded draws
    - **Property 1: Seeded draws are deterministic, bounded and JSON-safe**
    - In `prng.test.ts`; same seed gives deep-equal sequences of `n` draws (0 to 200), every draw in `[0, 1)`, input never mutated
    - **Validates: Requirements 2.1, 2.2, 2.4, 2.5, 2.6**

  - [x] 2.9 Write property test for large-text monotonicity
    - **Property 7: Large-text mode never reads and types faster**
    - In `human.test.ts`
    - **Validates: Requirements 4.8**

- [x] 3. Validate the phone config
  - [x] 3.1 Write `src/config.ts`
    - `PhoneConfig`, `ValidatedPhoneConfig` (carrying the validated `seed` next to `prng`, `network`, `human`, `protocolConfig`, `phoneNumber`, `serviceCode`), `isSyntheticPhoneNumber` with `/^\+23480000000(0[1-9]|[1-9][0-9])$/`
    - `validatePhoneConfig` in the fixed order: `createPrng(seed)` → `resolveNetworkProfile` → `resolveHumanProfile` → `resolveConfig(protocol)` → `serviceCode`/`phoneNumber` shape through `encodeRequest` then `decodeRequest` → synthetic range (`invalid_msisdn`, `field: "phoneNumber"`); return the first error
    - _Requirements: 1.4, 5.1, 5.2_

  - [x] 3.2 Write unit tests in `src/config.test.ts`
    - A valid config resolves with `seed` kept and protocol defaults applied; one invalid piece at a time returns that piece's error, and two invalid pieces return the earlier one (folds Property 8); `+2348000000001` and `+2348000000099` accepted, `+2348000000000` and `+2348000000100` give `invalid_msisdn`; a bad `serviceCode` gives the protocol's `invalid_service_code`
    - _Requirements: 5.1, 5.2_

- [x] 4. Build the session simulator
  - [x] 4.1 Write `src/session.ts` and wire `src/index.ts`
    - Types `SessionStatus`, `SessionState`, `StepRecord`, `GatewayResponse`, `Gateway`, `StepOutcome`, `SessionErrorCode` as in the design
    - `dial`, `sendInput` and `redial` delegating to one internal `runStep` that follows design Steps 1 to 8 exactly: guard clauses (`session_closed`, then `input_contains_delimiter` from `serializeText`, state unchanged); `sessionId` = `` `sid-${config.seed}-${redialCount}` ``; `simulatedReadTypeMs` 0 on dial and redial; pre-send expiry with no draws and no gateway call; `draw1` for `networkMs` then `draw2` for `dropped`; always call `gateway.send`, wrapping a throw as a failure
    - Step 7: pick `serverMs` (0 on drop or gateway error), advance `elapsedSessionMs` once before branching, then map status in order `dropped` → `failed` (with `error`) → `expired` (via `checkSessionLifetime`) → `ended` → `open`
    - Step 8 for every branch: `screen = measureScreen(screenText, protocolConfig)` (consistent with Requirement 5.5, since `measureReply` delegates to `measureScreen`; `""` on drop or failure), `wayBack = detectWayBack(screenText)`, `replyLate = checkReplyDeadline(serverMs, protocolConfig).late`, `menuDepth` and `stepIndex` from the counters; omit `error` entirely unless the status is `failed` so records stay JSON-exact
    - Replace the placeholder `src/index.ts` with re-exports of `prng`, `network`, `human`, `config` and `session` (types with `export type`); never export `gateway.ts` or `src/testing/`
    - _Requirements: 1.2, 1.3, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8_

  - [x] 4.2 Write the stub gateway and session generators
    - `src/testing/stub-gateway.ts`: `createStubGateway(responses)` returning each scripted `GatewayResponse` or `ErrorValue` in order and recording every `UssdRequest` it receives; a `runScript(config, steps, gateway)` helper that applies `dial`, `sendInput` and `redial` steps and collects the records and final state
    - Add `arbPhoneConfig` (synthetic phone numbers only) and `arbStubbedScript` to `src/testing/arbitraries.ts`; each step's stubbed response is a `CON`, an `END`, an error, an invalid `HttpReply`, or a large `serverMs`; drops come from choosing `dropProbability` 0 or 1, or from an oracle that replays `nextDraw` and `computeDropped`; pre-send expiry comes from a small `sessionLifetimeMs` or a slow `HumanProfile`
    - _Requirements: 7.9_

  - [x] 4.3 Write example tests in `src/session.test.ts`
    - Dial sends empty `text` and the profile's `networkCode`; later inputs send `serializeText` of the session's inputs under the dial's `sessionId` (folds Property 9)
    - `*` in an input gives `input_contains_delimiter` and a closed session gives `session_closed`, both with the state deep-equal to before (folds Property 11)
    - Redial gives a new `sessionId`, empty `text`, `elapsedSessionMs` 0, `redialCount + 1`, and ids stay distinct across three redials (folds Property 13)
    - One fixed seed and one step: the first draw gives the expected `networkMs`, the second the expected `dropped` (Requirement 6.3)
    - A happy path and an invalid `HttpReply` record the values from `measureScreen`, `detectWayBack` and `validateResponse`; an `END` reply records `ended`; a dropped step still reaches the stub gateway
    - _Requirements: 5.3, 5.4, 5.5, 5.9, 5.10, 5.12, 6.3, 6.4, 6.7, 6.8_

  - [x] 4.4 Write property test for step status mapping
    - **Property 12: The session status always matches what happened on the wire**
    - In `src/session.properties.test.ts`, tagged `// Feature: simulated-phone, Property 12: ...`, using `arbStubbedScript`; `failed` with `error` exactly on a gateway error or invalid reply; `dropped` with `screenText ""` exactly when dropped; pre-send `expired` with `serverMs` and `networkMs` 0 and no gateway call; post-reply `expired`; `ended` on a valid `END`; `open` otherwise; every status except `open` closes the session
    - **Validates: Requirements 5.11, 5.12, 6.4, 6.5, 6.6**

  - [x] 4.5 Write property test for the monotonic session clock
    - **Property 14: The session clock only moves forward**
    - In `src/session.properties.test.ts`; within each session `elapsedSessionMs` is non-decreasing and each record equals the previous value (0 on dial or redial) plus `simulatedReadTypeMs + networkMs + serverMs`, on every status branch
    - **Validates: Requirements 6.2, 6.9**

  - [x] 4.6 Write property test for deterministic replay
    - **Property 15: Replaying the same script from the same seed is exact**
    - In `src/session.properties.test.ts`; two runs of the same config, seed and stubbed script give deep-equal record lists and deep-equal final states
    - **Validates: Requirements 6.10**

  - [x] 4.7 Write property test for step record shape
    - **Property 10: Every step record is complete, plain-JSON bookkeeping**
    - In `src/session.test.ts`; exact field set, JSON round trip unchanged, `simulatedReadTypeMs` 0 on dial and redial and `readTypeTime` otherwise, `menuDepth` equal to the position in the session
    - **Validates: Requirements 5.6, 5.7, 5.8, 6.1**

- [x] 5. Checkpoint - Core simulator complete
  - Run `pnpm typecheck` and `pnpm vitest run packages/phone`. Ensure all tests pass, ask the user if questions arise.

- [x] 6. Build the gateway adapter
  - [x] 6.1 Write `src/gateway.ts`
    - `FetchLike`, `FetchResponseLike`, `GatewayAdapterOptions`, `GatewayAdapterErrorCode` and `createGatewayAdapter(options)` as in the design; `invalid_url` with `field: "url"` unless the URL parses as absolute `http:` or `https:`
    - `send` POSTs `encodeRequest(request)` with `Content-Type: application/x-www-form-urlencoded`, races an `AbortController` timed out at `timeoutMs`, returns `unreachable` on a fetch rejection and `timeout` on abort, and otherwise returns the status, `Content-Type` (or null) and body unchanged with `serverMs = Math.max(0, Math.round(now() - start))`; clears the timer on every path; never rejects
    - Error messages are the three fixed strings from the design; no `process.env`, the URL comes only from `options.url`; imports only `@ghost-callers/protocol` and the `Gateway` types from `./session.js`
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8_

  - [x] 6.2 Write unit tests in `src/gateway.test.ts` with an injected stub fetch
    - `https://` and `http://` URLs accepted; relative, unparsable and `ftp:` URLs give `invalid_url` (folds Property 16)
    - The stub sees method `POST`, the form header and `encodeRequest(request)` as body; a 500 status with an invalid body comes back unchanged; `serverMs` is the clock difference and never negative (folds Property 17)
    - A rejecting stub gives `unreachable` and a never-resolving stub with `vi.useFakeTimers()` gives `timeout`; neither message contains the URL, a header, the body or the thrown error's message (folds Property 18)
    - No test uses a real `fetch` or a real timer
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.9_

  - [x] 6.3 Write property test for adapter pass-through
    - **Property 17: The adapter sends the encoded request and reports the response unchanged**
    - In `src/gateway.test.ts`; any status, body and clock readings
    - **Validates: Requirements 7.2, 7.3, 7.6**

- [x] 7. Final checkpoint - Ensure all tests pass
  - From the repo root, run `pnpm typecheck`, `pnpm build` and `pnpm vitest run packages/phone`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional property tests and can be skipped for a faster MVP. Properties 2, 3, 5, 8, 9, 11, 13, 16 and 18 are covered by example tests instead of property tests.
- Required property tests (2.6, 2.7, 4.4, 4.5, 4.6) use fast-check with a fixed seed and `numRuns: 100`, each tagged `// Feature: simulated-phone, Property N: <title>`.
- No task adds manifest, tsconfig or import-purity meta-tests. Requirements 1.1 to 1.5 are met by the scaffold and the import rules in 4.1 and 6.1.
- `measureScreen(screenText, protocolConfig)` is used for every record, including `""` on a drop or failure. `measureReply` delegates to `measureScreen`, so this is consistent with Requirement 5.5.
- The session clock advances once per step before the status branch (design Step 7b), which is what Property 14 checks on every branch.
- All tests run offline and deterministically: only Stub_Gateways in session tests and only an injected `fetch` stub in gateway tests. Use `pnpm vitest run packages/phone`, never watch mode.
- `apps/web` must never import `@ghost-callers/phone/gateway` (`security.md`, SSRF).

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2", "2.3"] },
    { "id": 2, "tasks": ["2.4", "3.1"] },
    { "id": 3, "tasks": ["2.5", "3.2", "4.1"] },
    { "id": 4, "tasks": ["2.6", "2.7", "2.8", "4.2"] },
    { "id": 5, "tasks": ["2.9", "4.3", "4.4"] },
    { "id": 6, "tasks": ["4.5", "4.7"] },
    { "id": 7, "tasks": ["4.6"] },
    { "id": 8, "tasks": ["5"] },
    { "id": 9, "tasks": ["6.1"] },
    { "id": 10, "tasks": ["6.2"] },
    { "id": 11, "tasks": ["6.3"] },
    { "id": 12, "tasks": ["7"] }
  ]
}
```
