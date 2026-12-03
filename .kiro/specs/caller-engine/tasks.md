# Implementation Plan: Caller Engine

## Overview

Build `@ghost-callers/callers` (`packages/callers`) bottom-up: package scaffold, the persona schema with its three data files and loader, the LLM interface with offline test doubles and the OpenAI-compatible client, the two normalizers, then the visit loop and report drafting, and finally the root entry. All code is TypeScript (ESM, `NodeNext`, `.js` import extensions, `import type` for type-only symbols, `noUncheckedIndexedAccess` narrowed without `!`). The package depends only on `@ghost-callers/protocol` and `@ghost-callers/phone` (root entry only) and adds no external dependency. Run tests with `pnpm vitest run packages/callers`, never in watch mode.

Required tests are limited to schema tests, normalizer tests and core functional tests of `runVisit` and `draftReport`, plus the five required properties from the design: Properties 3, 4, 5, 6 and 9. Properties 1 and 2 are folded into the schema tests. The OpenAI client tests (Property 11) and the extra visit properties (7, 8, 10) are optional (`*`).

## Tasks

- [ ] 1. Scaffold the `packages/callers` package
  - Create `packages/callers/package.json` as in the design: name `@ghost-callers/callers`, `"type": "module"`, `"private": true`, `"license": "MIT"`, `exports` for `"."` (`./src/index.ts`), `"./openai"` (`./src/openai.ts`) and `"./personas"` (`./src/personas.ts`), each with conditions in the order `@ghost-callers/source` → `types` (`./dist/*.d.ts`) → `default` (`./dist/*.js`); scripts `"typecheck": "tsc --noEmit"` and `"build": "tsc -p tsconfig.build.json"`; exactly two dependencies, `"@ghost-callers/protocol": "workspace:*"` and `"@ghost-callers/phone": "workspace:*"`
  - No external dependency, so the `catalog:` block of `pnpm-workspace.yaml` stays unchanged; `vitest`, `fast-check` and `@types/node` come from the root devDependencies
  - Create `tsconfig.json` (extends `../../tsconfig.base.json`, `include: ["src"]`, `noEmit: true`) and `tsconfig.build.json` (extends `./tsconfig.json`, `noEmit: false`, `rootDir: "src"`, `outDir: "dist"`, excludes `src/**/*.test.ts` and `src/testing/**`, `customConditions: []`), mirroring `packages/phone`
  - Create `packages/callers/.env.example` with `GHOST_LLM_BASE_URL=`, `GHOST_LLM_MODEL=`, `GHOST_LLM_API_KEY=` and `GHOST_LLM_TIMEOUT_MS=`, all empty
  - Create a placeholder `src/index.ts` (`export {};`) so typecheck has an input; task 7.4 fills it in
  - Run `pnpm install` so the workspace links the new package
  - _Requirements: 1.1, 1.2, 1.8, 1.9, 20.7_

- [ ] 2. Persona schema, steering link, persona files and loader
  - [ ] 2.1 Write `src/schema.ts`
    - `PERSONA_SCHEMA_VERSION`, `NetworkLabel`, `RedialTrigger`, `Goal`, `PersonaVoice`, `PersonaBody`, `PersonaLens`, `PersonaBehaviour`, `Persona`, `PersonaErrorCode` exactly as in the design, reusing phone's `HumanProfile` and `NetworkProfile` and protocol's `ProtocolConfigOverrides`
    - `validatePersona(value: unknown)` running the ten checks in the design's validation order, first failure wins, then the unknown top-level key check last (`field` = the key); reuse phone's `isSyntheticPhoneNumber`, `resolveNetworkProfile` (on `BUILT_IN_NETWORK_PROFILES[label]` with `networkOverrides` merged, field prefixed `body.network.`), `resolveHumanProfile` (prefix `body.human.`) and protocol's `resolveConfig` (prefix `body.protocol.`) and `isGsm7Text`
    - Every `invalid_persona` message is fixed text naming the field or check, never the supplied value
    - `personaPhoneConfig(persona, { seed, serviceCode })` returning a `PhoneConfig` with the persona's `phoneNumber`, `body.human`, `body.protocol` when present, and the built-in profile for `body.network` with `body.networkOverrides` applied
    - Core-module rules: import only built-ins, `@ghost-callers/protocol` and the root of `@ghost-callers/phone`; no `node:*`, `fetch`, `process`, `Date.now`, `setTimeout` or `Math.random`; no branch on a persona's `id`
    - _Requirements: 1.4, 2.1, 2.2, 2.3, 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13, 3.14, 4.1_

  - [ ] 2.2 Link the live schema from the persona voice steering
    - Run only after `packages/callers/src/schema.ts` exists (task 2.1)
    - In `.kiro/steering/persona-voice.md`, replace the paragraph that starts with `TODO (Spec 4):` with one line consisting of `#` immediately followed by `[[file:packages/callers/src/schema.ts]]`; change nothing else in the file (frontmatter, tables and bullets stay as they are)
    - _Requirements: 21.1_

  - [ ] 2.3 Write the three persona files in `packages/callers/personas/`
    - `mama-ngozi.json` exactly as in the design's full listing, including the goal instruction "Check your balance first to be sure you have enough, then send ₦5,000 to ADA OKAFOR, account 0000000001." and the widened lens `over_length`, `no_way_back`, `slow_reply`, `unclear_confirmation`, `pin_exposed`, `session_timeout`, `deep_menu`, `goal_not_completed` with `menuDepthTolerance` 4
    - `musa.json`: `+2348000000002`, "Musa" / "Driver who works long routes between cities", `["ha", "en"]`, "Hausa-first; reads menu words in plain English", `2G-Rural`, `readingWpm` 160, `keypressSeconds` 0.9, lens `double_charge`, `deep_menu`, `no_way_back`, `slow_reply`, `unclear_confirmation`, `pin_exposed`, `session_timeout`, `goal_not_completed` with `menuDepthTolerance` 5, `redialOn ["dropped"]`, `maxRedials` 2, `onRedial` "Kai, network ya katse. Bari in sake gwadawa."
    - `chidi.json`: `+2348000000003`, "Chidi" / "Retired teacher who is partially sighted", `["en"]`, "Careful, formal English", `3G-Urban`, `readingWpm` 90, `keypressSeconds` 1.5, `largeTextMode { charsPerLine 12, linesPerPage 4, scrollSeconds 2.5 }`, lens `over_length`, `unclear_confirmation`, `pin_exposed`, `goal_not_completed` with `menuDepthTolerance` 5, `redialOn []`, `maxRedials` 0, `onRedial` "The call was cut off. I will dial again."
    - Musa and Chidi share the goal `send-5000` with instruction "Send ₦5,000 to ADA OKAFOR, account 0000000001.", facts `recipientAccount` "0000000001", `amount` "5000", `pin` "1234", and `successText` "Sent NGN 5,000"
    - `voice.examples` (1 to 5 lines, at most 160 characters each) come from the register table in `persona-voice.md` and the phrase lists in `nigerian-context.md`: a capable adult in their own language mix, no stereotype, caricatured English or mockery; the menu is the joke, never the caller
    - Synthetic data only: MSISDNs `+2348000000001` to `+2348000000003`, account `0000000001`, payee `ADA OKAFOR`, PIN `1234`; no operator names
    - Musa's Hausa lines (including `onRedial`) keep their native-speaker review note: JSON can't hold comments and the schema rejects unknown keys, so the note lives as a comment beside Musa's `onRedial` assertion in `personas.test.ts` (task 2.6)
    - _Requirements: 5.1, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 5.14, 5.15, 5.16, 5.17, 5.18, 20.8_

  - [ ] 2.4 Write the persona loader in `src/personas.ts`
    - `PERSONAS_DIR = new URL("../personas/", import.meta.url)`, `PersonaLoadError` and `loadPersonas(dir?)` as in the design, using `node:fs/promises` (the only Runtime_File that imports `node:*`)
    - Read every `*.json` sorted by file name; return the first failure in that order as `persona_unreadable`, `persona_bad_json`, the validator's `invalid_persona` unchanged, or `persona_id_mismatch`, each with `file` set to the file name
    - _Requirements: 1.6, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7_

  - [ ] 2.5 Write schema tests in `src/schema.test.ts`
    - Create `src/testing/fixtures.ts` with a valid test persona (synthetic number from the range but not `0001` to `0003`, e.g. `+2348000000010`); never imported by runtime source
    - The fixture validates; one broken field per validation step returns `invalid_persona` naming that dotted path (`body.human.readingWpm`, `body.network.dropProbability`, `body.protocol.<field>`, ...); two broken fields name the earlier one; the message never contains the broken value (folds Property 2)
    - `+2348000000000` and `+2348000000100` are rejected; an unknown `networkOverrides` key is rejected; an unknown top-level key (e.g. `typoRate`) is rejected with `field` = that key
    - `personaPhoneConfig` merges the label and overrides and passes phone's `validatePhoneConfig` with `*919#` for seeds 0 and 4294967295
    - _Requirements: 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 3.11, 3.12, 3.13, 3.14, 4.1, 4.2_

  - [ ] 2.6 Write persona file and loader tests in `src/personas.test.ts`
    - `loadPersonas()` returns exactly `chidi`, `mama-ngozi`, `musa` in file-name order; each `id` equals its file stem, each `phoneNumber` is synthetic, ids and numbers are distinct, and every lens kind is one of the ten kinds in `product.md` other than `input_kills_session` (folds Property 1)
    - A table test pins the shipped values the eval relies on: phone numbers, network labels, human profiles, `behaviour`, both widened lenses, Mama Ngozi's and the shared `goal.instruction`, `successText` and each `onRedial`; put the Hausa native-speaker review note as a comment beside Musa's `onRedial` assertion
    - Temp-dir cases (using `node:fs` and `node:os` in the test only): bad JSON gives `persona_bad_json`, an `id` that differs from the file stem gives `persona_id_mismatch`, an invalid persona gives `invalid_persona` with `file`, and with two bad files the first in name order is reported
    - _Requirements: 5.1, 5.2, 5.3, 5.5, 5.6, 5.8, 5.9, 5.10, 5.11, 5.12, 5.13, 5.14, 5.15, 5.16, 5.18, 6.2, 6.4, 6.5, 6.6, 6.7_

- [ ] 3. LLM interface, offline test doubles and the OpenAI-compatible client
  - [ ] 3.1 Write `src/llm.ts` (types only)
    - `ChatMessage`, `LlmRequest`, `LlmResponse`, `LlmErrorCode` and `LlmClient` with one method `complete` returning `Promise<Result<LlmResponse, ErrorValue<LlmErrorCode>>>`
    - _Requirements: 7.1, 7.2_

  - [ ] 3.2 Write the stub LLM and the scripted gateway in `src/testing/`
    - `stub-llm.ts`: `createStubLlm(script)` returning scripted reply texts or scripted `ErrorValue`s in order and recording every `LlmRequest`; an exhausted script returns `llm_bad_response` instead of throwing
    - `stub-gateway.ts`: `createFnGateway(fn)` answering each `UssdRequest` from a function of its `text` (a `GatewayResponse` with a `text/plain` `CON`/`END` reply and a chosen `serverMs`, or an `ErrorValue`) and recording every request; small `con(body)` / `end(body)` helpers
    - Never exported from `index.ts` and never imported by runtime source
    - _Requirements: 7.3, 7.4, 7.5_

  - [ ] 3.3 Write the OpenAI-compatible client in `src/openai.ts`
    - `LlmConfig`, `LLM_ENV` (the only place the four variable names are written), `llmConfigFromEnv(env)` returning `missing_llm_env` / `invalid_llm_env` with `field` = the variable name and fixed messages, `timeoutMs` defaulting to 60000; reads only the passed `env`, never `process.env`
    - `FetchLike` and `createOpenAiCompatibleClient(config, { fetch })` following the design's `complete` pseudocode: POST `{baseUrl without trailing slash}/chat/completions`, `Content-Type: application/json`, body exactly `model`, `messages`, `temperature`, `max_tokens`, `stream: false` (no `response_format`), `Authorization: Bearer <key>` only for a non-empty key, `AbortController` timeout, `clearTimeout` in `finally`, never rejects
    - The API key lives only in the closure; the returned object exposes only `complete`; every error message is one of the fixed strings and never contains the key, URL, model, a header or a body
    - _Requirements: 1.5, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 8.13, 8.14, 20.1, 20.2, 20.3, 20.4, 20.10_

  - [ ]* 3.4 Write unit tests in `src/openai.test.ts` with an injected stub fetch
    - URL join with and without a trailing slash; exact body shape; `Authorization` present only with a non-empty key; `JSON.stringify(client)` holds no key
    - 500 gives `llm_http_error`; a rejecting fetch gives `llm_unreachable`; a never-resolving fetch with `vi.useFakeTimers()` gives `llm_timeout`; a body without `choices[0].message.content` or an unparsable body gives `llm_bad_response`; no error message contains the fake key, URL or request body (folds Property 11)
    - `llmConfigFromEnv` names the missing or invalid variable and never echoes its value
    - _Requirements: 8.2, 8.3, 8.4, 8.6, 8.7, 8.8, 8.9, 8.10, 8.11, 8.12, 8.13, 8.14, 20.1, 20.3, 20.4, 20.5_

- [ ] 4. Action and report normalizers
  - [ ] 4.1 Write the shared JSON helpers in `src/json-extract.ts`
    - The `Repair` type, `stripNoise`, `findJsonCandidates` (the design's O(n) bracket scan, counting only brackets outside `"`-strings), `lenientParse` (cumulative trailing comma → single quotes only when no `"` → unquoted keys → `True`/`False`/`None`), `lookupAlias` (case-insensitive, ignoring non-alphanumerics, first alias in list order)
    - Small shared helpers used by both normalizers, `visit.ts` and `report.ts`: `isPlainObject` and `firstCodePoints(text, n)`
    - _Requirements: 1.4, 9.1, 9.2, 9.4, 9.5_

  - [ ] 4.2 Write the action normalizer in `src/normalize.ts`
    - `CallerAction`, `NormalizeLimits`, `NormalizeErrorCode`, `NormalizedAction`, `INPUT_ALIASES`, `THOUGHT_ALIASES`, `NEST_KEYS` and `normalizeAction` following the design pseudocode: noise strip → JSON candidates (aliases, one level of `NEST_KEYS`) → alias field regex → "press" phrase or bare token, keeping the first bad-input error
    - `cleanInput`: array → first element (`array_input`), non-negative safe integer → decimal string (`numeric_input`), hang-up words → `hang_up`, strip quotes, whitespace, commas and a leading `NGN`/`₦` (`cleaned_input`), then check empty → `*` → charset `^[0-9#]+$` → length; a bare `0000000001` keeps its leading zeros through the regex fallback
    - `makeAction`: trim, collapse whitespace, cut to `maxThoughtLength` code points (`truncated_thought`), else null (`missing_thought`); keep `₦` in thoughts
    - Total and pure: never throws, same input gives a deep-equal result
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 11.1, 11.2, 11.3, 11.4, 12.1, 12.2, 12.4_

  - [ ] 4.3 Write the report normalizer in `src/normalize-report.ts`
    - `RawComplaint`, `NormalizedReport` and `normalizeReport(raw, { maxComplaints, maxComplaintLength })` with the design's Report_Aliases: first candidate with a complaints alias or a top-level array of objects; text trimmed and cut, empty items skipped; kind trimmed and lowercased or null, unchecked; cites from the cites alias then from the text via `/\bE\s?-?\s?(\d{1,4})\b/gi`, canonical `E<digits>`, deduplicated in first-seen order; summary alias or null
    - Bullet/numbered-line fallback with `regex_fallback` (kind from `kind: x`, else first snake_case word, else null); ids `C1..Cn`; at most `maxComplaints`; never throws or errs, never adds or drops a cited id
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8_

  - [ ] 4.4 Write the normalizer generators in `src/testing/arbitraries.ts`
    - `arbLimits`, `arbKeypadInput(maxInputLength)`, `arbThought` (short sentences that may contain `₦`, or null), and `arbDriftedAction` returning `{ text, expected }` where `text` is the clean form `JSON.stringify({ thought, input })` with any subset of the design's fixed decorations applied (code fence, `<think>` prefix, prose before and after, trailing comma, single quotes only when the thought has no quote characters, alias key names, one level of nesting under `action`, numeric input only for a plain integer without a leading zero)
    - Never imported by runtime source
    - _Requirements: 7.5_

  - [ ] 4.5 Write example tests in `src/normalize.test.ts`
    - A fixture table of real drift shapes: fence, `<think>` (closed and unclosed), prose around JSON, trailing comma, single quotes, unquoted keys, `True`, alias keys, nested `action`, numeric input, array input, `NGN 5,000`, `'key': 0000000001` with leading zeros, "I will press 2", bare `2`, `hang up`, `*` → `input_contains_delimiter`, `abc` → `input_not_keypad`, 25 digits → `input_too_long`, empty and whitespace → `empty_response`, prose with no keys → `no_action`
    - Each case checks the action, the thought (including null with `missing_thought`) and the Repair_Tags in order
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 10.9, 10.10, 10.11, 11.1, 11.2, 11.3, 12.1, 12.2_

  - [ ] 4.6 Write property test for normalizer totality
    - **Property 3: `normalizeAction` is total**
    - In `src/normalize.test.ts`, tagged `// Feature: caller-engine, Property 3: normalizeAction is total`; fixed seed, `numRuns: 100`; `fc.string({ unit: "binary", maxLength: 10_000 })` plus explicit empty, whitespace-only and lone-surrogate (`"\uD800"`) cases with `arbLimits`; every call returns a `Result` and never throws, and two calls give deep-equal results
    - **Validates: Requirements 12.3, 12.4**

  - [ ] 4.7 Write property test for keypad-safe input
    - **Property 5: Accepted input is always keypad-safe**
    - In `src/normalize.test.ts`, tagged `// Feature: caller-engine, Property 5: ...`; over the same string generators, whenever the result is `kind: "input"` its input matches `^[0-9#]{1,maxInputLength}$`, contains no `*`, passes protocol's `serializeText` and `isGsm7Text`
    - **Validates: Requirements 10.12, 20.9**

  - [ ] 4.8 Write property test for drift recovery
    - **Property 4: Drift never loses a valid action**
    - In `src/normalize.test.ts`, tagged `// Feature: caller-engine, Property 4: ...`, using `arbDriftedAction`; `normalizeAction(text)` returns `expected`; the undecorated case is the clean history form `{"thought": ..., "input": ...}` that `buildDecisionMessages` replays (round trip)
    - **Validates: Requirements 9.1, 9.2, 9.4, 9.5, 9.6, 9.11, 9.12, 10.2, 11.4**

  - [ ] 4.9 Write example tests in `src/normalize-report.test.ts`
    - JSON object with `complaints`, top-level array, alias keys (`issues`, `type`, `evidence`), ids inside the text, `E 3` / `e-3` spellings canonicalized to `E3`, duplicates kept once, an unknown id such as `E99` kept, bullet-list fallback with `regex_fallback`, empty and unreadable replies giving zero complaints, `maxComplaints` and `maxComplaintLength` cuts, `C1..Cn` ids
    - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7, 18.8_

  - [ ] 4.10 Write property test for citation provenance
    - **Property 6: Report citations are copied, never invented or filtered (provenance half)**
    - In `src/normalize-report.test.ts`, tagged `// Feature: caller-engine, Property 6: ...`; for all strings (including generated JSON-ish replies with `E<digits>` tokens), `normalizeReport` never throws and every id in every complaint's `cites` occurs in the raw reply as an Evidence_Id_Token
    - **Validates: Requirements 18.8, 18.9**

- [ ] 5. Checkpoint - Schema and normalizers complete
  - Run `pnpm typecheck` and `pnpm vitest run packages/callers`. Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Decision prompts and the visit loop
  - [ ] 6.1 Write the visit types and options in `src/visit.ts`
    - `VisitOptions`, `DEFAULT_VISIT_OPTIONS` (`maxSteps` 20, `maxDecisionRetries` 1, `historyTurns` 6, `temperature` 0.2, `maxTokens` 200, `maxInputLength` 20, `maxThoughtLength` 200), `resolveVisitOptions` returning `invalid_visit_options` with `field` = the option name for any value outside the design's ranges
    - `CallerStepAction`, `DecisionMeta`, `TraceStep`, `DecisionFailure`, `VisitOutcome`, `VisitTrace`, `VisitErrorCode` exactly as in the design; plain JSON only (optional `error` omitted when absent, never `undefined`)
    - _Requirements: 14.1, 14.2, 17.1, 17.7_

  - [ ] 6.2 Write the decision prompts in `src/prompts.ts`
    - `buildDecisionMessages({ persona, goal, history, historyTurns })`: the design's system prompt built only from `name`, `role`, `voice.register`, `voice.languages`, `voice.examples`, the goal's `instruction` and `facts`, and fixed rules text; the last `historyTurns` input steps replayed as user `Screen:\n{screen before the step}` / assistant `JSON.stringify({ thought, input })`, never the raw reply; the latest screen as `Screen:\n{screenText}`, preceded by `The network dropped. You dialled again.` when the latest step is a redial
    - `buildRepairMessage(error)`: one user message naming the failure and restating the JSON format and the `0`-`9`/`#` rule
    - _Requirements: 9.10, 13.1, 13.2, 13.3, 13.4_

  - [ ] 6.3 Implement `runVisit` in `src/visit.ts`
    - Follow the design's `runVisit` pseudocode and loop invariant: resolve options (no request on error), dial once (phone error returned unchanged), then per iteration check Goal_Match first, then a closed session (redial only for a status in `behaviour.redialOn` while `redials < maxRedials`, with `voice.onRedial` as the thought and no LLM call; `ended` is final), then the step budget (`budget_exhausted`), then one Decision_Turn with up to `maxDecisionRetries` repair calls (assistant message = first 500 code points of the rejected reply, plus `buildRepairMessage`)
    - Record a `DecisionFailure` per rejected reply; `decision_failed` when every reply is rejected; `hung_up` with `finalThought` and no request; `llm_error` keeps the partial trace and sets `error`; `phone_rejected` on a `sendInput`/`redial` error; `options.goal` overrides `persona.goal` in prompts, goal detection and the trace
    - Copy every phone `StepRecord` unchanged; count every LLM call in `llmCalls`; send the gateway only normalized Keypad_Inputs; no per-persona branches; nothing secret in the trace
    - _Requirements: 2.4, 13.5, 13.6, 14.3, 14.4, 14.5, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.10, 15.11, 16.1, 16.2, 16.3, 16.4, 17.2, 17.4, 17.6, 17.7, 20.6, 20.9, 20.10_

  - [ ] 6.4 Add visit fixtures and the script generator
    - In `src/testing/fixtures.ts`: a `bankLikeScreen(text)` function that answers a small `*919#`-style menu (main menu with `1. Check balance` and `2. Send money`, account, amount, PIN, then `END Sent NGN 5,000 to ADA OKAFOR. Thank you.`)
    - In `src/testing/arbitraries.ts`: `arbScript` producing a list of gateway answers (`CON`, `END`, error, success screen), stub LLM replies (clean, drifted, invalid, `hang_up`, LLM error), a persona `behaviour` and a `dropProbability` of 0 or 1
    - _Requirements: 7.4, 7.5_

  - [ ] 6.5 Write core functional tests in `src/visit.test.ts`
    - Happy path with `bankLikeScreen` to `goal_reached`, with the success screen as the last step; an `END` success screen gives `goal_reached`, not `ended`
    - Hang-up gives `hung_up` with `finalThought` and no extra gateway request; one rejected reply then a valid one succeeds with `llmCalls` 2 and one `DecisionFailure`; all replies rejected gives `decision_failed`; an LLM error gives `llm_error` with the steps so far and `error`
    - With `dropProbability` 1 and `redialOn ["dropped"]`, `maxRedials` 2: two redial steps with `voice.onRedial`, no LLM call for them, outcome `dropped`; the same with `redialOn []` stops at the first drop; a wanted redial at `maxSteps` gives `budget_exhausted`
    - History replays at most `historyTurns` input steps as clean JSON; `options.goal` overrides the persona goal; an invalid option gives `invalid_visit_options` with no gateway request; a dial config error is returned unchanged; records keep `stepIndex === i` and each input equals its record's `input` (folds Properties 7, 8 and 10 as examples)
    - _Requirements: 13.3, 13.4, 13.5, 13.6, 14.2, 14.3, 14.4, 14.5, 15.1, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.10, 15.11, 16.1, 16.2, 16.3, 16.4, 17.2, 17.4, 17.6_

  - [ ] 6.6 Write property test for exact replay
    - **Property 9: Visits replay exactly**
    - In `src/visit.test.ts`, tagged `// Feature: caller-engine, Property 9: Visits replay exactly`, using `arbScript`; two runs with the same persona, phone config, scripted gateway and stub LLM script give deep-equal traces, and each trace equals `JSON.parse(JSON.stringify(trace))`
    - **Validates: Requirements 14.5, 17.7, 17.8**

  - [ ]* 6.7 Write property test for trace fidelity
    - **Property 7: The trace is the phone's record, in order**
    - In `src/visit.properties.test.ts`, using `arbScript`; `steps[i].record.stepIndex === i`, records equal those phone returned, and each input step's `input` equals its record's `input`
    - **Validates: Requirements 14.3, 15.5, 17.2, 17.3**

  - [ ]* 6.8 Write property test for budget and redial limits
    - **Property 8: Budget and redial limits hold**
    - In `src/visit.properties.test.ts`; `1 ≤ steps.length ≤ maxSteps`, `redials ≤ maxRedials`, every redial follows a record whose status is in `redialOn`, and `redialOn: []` never redials
    - **Validates: Requirements 15.10, 16.3, 16.4, 16.5**

  - [ ]* 6.9 Write property test for goal detection
    - **Property 10: Goal detection is exact**
    - In `src/visit.properties.test.ts`; `goalReached` is true exactly when some record with status `open` or `ended` contains `successText` ignoring case, and that record is the last step
    - **Validates: Requirements 15.7, 17.4, 17.5**

- [ ] 7. Report drafting and the root entry
  - [ ] 7.1 Write `src/report.ts` and add `buildReportMessages` to `src/prompts.ts`
    - `buildReportMessages({ persona, trace, evidence, maxTraceSteps })`: the design's report system prompt from `name`, `role`, `voice.register`, the goal's `instruction`, the outcome, a condensed form of the last `maxTraceSteps` steps and one `{id} {kind}: {summary}` line per item, telling the model to name the kind, cite ids from the list only, still state unmeasured complaints with `"cites": []`, and answer with one JSON object
    - In `report.ts`: `EvidenceItemLike`, `ReportOptions`, `DEFAULT_REPORT_OPTIONS` (0.2, 700, 10, 300, 24, 4000), `resolveReportOptions` (`invalid_report_options` with `field`, no LLM call), `DraftReport` and `draftReport` following the design pseudocode: exactly one LLM call, LLM errors returned unchanged, `raw` = first `maxRawChars` code points
    - Evidence items are used only for the prompt and never modified; citations are copied verbatim (unknown ids kept, empty `cites` kept); no verdict field; no import of `@ghost-callers/evidence` or `@ghost-callers/guard`
    - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.11, 19.12, 20.6_

  - [ ] 7.2 Write core functional tests in `src/report.test.ts`
    - The recorded request lists every evidence item as `{id} {kind}: {summary}` and is separate from decision messages; exactly one LLM call
    - A stub reply citing `E99` (not in the list) keeps `E99`; a reply citing nothing keeps `cites: []` even when evidence exists; an LLM error is returned unchanged; an invalid option gives `invalid_report_options` with no LLM call; `raw` is cut at `maxRawChars`; the result and each complaint hold exactly the design's fields
    - _Requirements: 19.2, 19.3, 19.4, 19.5, 19.6, 19.7, 19.8, 19.9, 19.11_

  - [ ] 7.3 Write property test for evidence independence
    - **Property 6: Report citations are copied, never invented or filtered (independence half)**
    - In `src/report.test.ts`, tagged `// Feature: caller-engine, Property 6: ...`; for any list of `EvidenceItemLike` and a fixed stub reply, `draftReport` returns the same `complaints`, and the evidence list is left unmodified
    - **Validates: Requirements 19.8, 19.9, 19.10**

  - [ ] 7.4 Wire the root entry `src/index.ts`
    - Replace the placeholder with re-exports from `schema`, `llm`, `json-extract` (the `Repair` type), `normalize`, `normalize-report`, `prompts`, `visit` and `report` (types with `export type`)
    - Never export `openai.ts`, `personas.ts` (they stay behind `./openai` and `./personas`) or anything from `src/testing/`
    - _Requirements: 1.3, 1.7_

- [ ] 8. Final checkpoint - Ensure all tests pass
  - From the repo root in PowerShell, run `pnpm typecheck`, `pnpm build` and `pnpm vitest run packages/callers`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP: the OpenAI client tests (3.4, folding Property 11) and the extra visit properties (6.7, 6.8, 6.9). Properties 1 and 2 are folded into the schema tests (2.5, 2.6); Properties 7, 8 and 10 are also covered by examples in 6.5.
- Required property tests (4.6, 4.7, 4.8, 4.10, 6.6, 7.3) use fast-check with a fixed seed and `numRuns: 100`, each tagged `// Feature: caller-engine, Property N: <title>`.
- No task adds manifest, `package.json`, tsconfig or import-purity meta-tests. Requirements 1.1 to 1.9 are met by the scaffold and the import rules stated in each implementation sub-task.
- All tests run offline and deterministically with the stub LLM, the scripted gateway and injected `fetch` stubs. No test touches a real LLM, socket or `process.env`.
- Requirement 5.18 stays open after this plan: Musa's Hausa lines need a native Hausa speaker's review before they appear in the demo or video. The note sits beside Musa's `onRedial` assertion in `personas.test.ts`.
- Planted bug 4 (`input_kills_session`) is out of reach for the shipped callers because inputs are limited to `^[0-9#]+$`; no shipped lens lists it.
- Task 2.2 must run after task 2.1 so the steering file never points at a missing file.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.3", "3.1", "4.1"] },
    { "id": 2, "tasks": ["2.2", "2.4", "2.5", "3.2", "3.3", "4.2", "4.3"] },
    { "id": 3, "tasks": ["2.6", "3.4", "4.4", "4.5", "4.9"] },
    { "id": 4, "tasks": ["4.6", "4.10"] },
    { "id": 5, "tasks": ["4.7"] },
    { "id": 6, "tasks": ["4.8"] },
    { "id": 7, "tasks": ["5"] },
    { "id": 8, "tasks": ["6.1"] },
    { "id": 9, "tasks": ["6.2", "6.4"] },
    { "id": 10, "tasks": ["6.3", "7.1"] },
    { "id": 11, "tasks": ["6.5", "6.7", "7.2", "7.4"] },
    { "id": 12, "tasks": ["6.6", "6.8", "7.3"] },
    { "id": 13, "tasks": ["6.9"] },
    { "id": 14, "tasks": ["8"] }
  ]
}
```
