# Implementation Plan: Haunted Bank

## Overview

Build `@ghost-callers/haunted-bank` (`apps/haunted-bank`) bottom-up: package scaffold, the pure engine data layer, the fixed-mode state machine, the eight broken-mode planted bugs, then the Hono service. After that, write the shared property definitions (Properties 1 to 6, with 6a and 6b) that pass on fixed mode and fail on broken mode. Last, generate and commit the PBT matrix artifact and add the drift test that keeps it honest. All code is TypeScript (ESM, `NodeNext`, `.js` import extensions). Run tests with `pnpm vitest run apps/haunted-bank`, never in watch mode.

## Tasks

- [ ] 1. Scaffold the `apps/haunted-bank` package
  - Confirm `hono` and `@hono/node-server` are in the `catalog:` block of `pnpm-workspace.yaml` (they are already listed as `hono: ^4.13.23` and `"@hono/node-server": ^2.1.11`); add them there first if missing. Do not add them anywhere else with a version
  - Create `apps/haunted-bank/package.json` as in the design: name `@ghost-callers/haunted-bank`, `"type": "module"`, `"private": true`, `exports` for `"."` and `"./engine"` with conditions in the order `@ghost-callers/source` → `types` → `default`, scripts `typecheck`, `build`, `start` and `pbt:matrix`, dependencies `@ghost-callers/protocol: "workspace:*"`, `hono: "catalog:"`, `@hono/node-server: "catalog:"`
  - Create `tsconfig.json` (extends `../../tsconfig.base.json`, `include: ["src"]`, `noEmit: true`) and `tsconfig.build.json` (`noEmit: false`, `rootDir: "src"`, `outDir: "dist"`, excludes `src/**/*.test.ts` and `src/testing/**`, `customConditions: []`), mirroring `packages/protocol`
  - Create `.env.example` with `BANK_MODE=`, `SLOW_DELAY_MS=` and `PORT=` (empty values)
  - Run `pnpm install` so the workspace links the new package
  - _Requirements: 1.1, 7.6_

- [ ] 2. Build the engine data layer
  - [ ] 2.1 Write engine types, config and planted-bug list
    - `src/engine/types.ts`: `BankMode`, `ScreenId`, `BankConfig`, `BankConfigOverrides`, `CallerAccount`, `Payee`, `Debit`, `LedgerState`, `StepInput`, `StepResult`, `PlantedBugKind`, `PlantedBug`, exactly as in the Data Models section
    - `src/engine/config.ts`: frozen `DEFAULT_BANK_CONFIG` and pure `resolveBankConfig(overrides)` that delegates screen and timing fields to `resolveConfig` from `@ghost-callers/protocol`, then validates `slowDelayMs` (default 11000), `fastDelayMs` (0 to 1000, default 0), `duplicateWindowMs` (default 600000) and `startingBalanceNaira` (default 50000), returning `invalid_config` naming the first bad field and never its value
    - `src/engine/bugs.ts`: frozen `PLANTED_BUGS` with 8 entries, one per kind, no duplicate kind
    - _Requirements: 4.9, 7.1, 7.2, 7.3, 7.7_

  - [ ] 2.2 Write `formatNaira` in `src/engine/format.ts`
    - Build the `NGN ` prefix and `,` thousands separators by hand (no `Intl`), whole naira only
    - _Requirements: 6.6, 10.2_

  - [ ] 2.3 Write ledger helpers in `src/engine/ledger.ts`
    - `isSyntheticMsisdn` accepting exactly `+2348000000001` to `+2348000000099`
    - `seedLedger(config)`: 99 caller accounts (`00000010NN`, `startingBalanceNaira`) and the three invented payees `0000000001 ADA OKAFOR`, `0000000002 TUNDE BALOGUN`, `0000000003 HAUWA SANI`
    - `findDuplicate` (latest debit with the same `phoneNumber` + recipient + amount where `nowMs - atMs < windowMs`, negative difference counts) and `addDebit` (id `D<n>`, subtracts the balance, never mutates input)
    - _Requirements: 6.1, 6.2, 6.3, 10.3_

  - [ ]* 2.4 Write unit tests for the data layer
    - `config.test.ts`: defaults and one invalid override per field naming the field; `format.test.ts`: 0, 5, 5000, 50000, 1234567; `ledger.test.ts`: seeded phones are synthetic, account numbers are 10 digits, `isSyntheticMsisdn` boundaries (`+2348000000000` and `+2348000000100` rejected); `bugs.test.ts`: 8 entries, 8 distinct kinds
    - _Requirements: 4.9, 6.2, 6.6, 7.2, 7.3_

- [ ] 3. Implement the fixed-mode state machine
  - [ ] 3.1 Write fixed-mode screen builders in `src/engine/screens.ts`
    - One builder per screen id with the exact texts from the fixed-mode screen table, including the `Last transfer: ... successful` line on `main`, the one-line hint placed above a screen, the `amount_numbers_only` variant and the `END` texts (success, exit, cancelled, replay, not registered, insufficient funds)
    - Every `CON` screen ends with `0. Back` (or `0. Exit` on `main`); all text GSM-7 safe
    - _Requirements: 2.1, 2.2, 2.3, 3.3, 5.1, 5.3, 5.9, 10.1, 10.2_

  - [ ] 3.2 Write `handleUssdStep` in `src/engine/step.ts` and the subpath entry `src/engine.ts`
    - Replay loop over `parseText(text)` from `main` with a back stack, per the design algorithm; unknown caller → not-registered `END`; input after an `END` → replay `END` with no debit
    - Fixed-mode transition table: balance/offers, recipient → amount → confirm → PIN (4 send-flow screens), `0` pops, `0` on `main` exits, invalid option re-shows with hint, `Account not found`, `Insufficient funds`, amount 0 hint, `Enter amount in numbers only`, `Enter 4 digits`, any 4-digit PIN accepted
    - Debit only in the PIN transition when `isLast`; duplicate within `duplicateWindowMs` returns the original success text with the ledger unchanged; `serverDelayMs = config.fastDelayMs`; return `screenId`
    - `src/engine.ts` re-exports the engine public surface listed in the design
    - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 2.4, 2.5, 2.6, 2.7, 3.1, 3.2, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 3.10, 5.2, 5.4, 5.5, 5.6, 5.7, 5.8, 6.3, 6.4_

  - [ ] 3.3 Write the engine import-purity test in `src/engine/purity.test.ts`
    - Read `src/engine.ts` and `src/engine/*.ts` (excluding tests); assert every import specifier is relative or `@ghost-callers/protocol`, and no file mentions `process`, `setTimeout` or `Date.now`. Keep it short
    - _Requirements: 1.3, 7.7_

  - [ ]* 3.4 Write fixed-mode example tests in `src/engine/step.test.ts`
    - Empty `text` gives main menu; balance `NGN 50,000` with Offers; offers screen; `0` goes back from balance, offers and PIN; `0` on main ends; invalid option hint; happy-path transfer shows the exact confirmation text, debits once and ends with the payee name; `Account not found`; `Insufficient funds`; `Enter 4 digits`; letters on amount re-ask; `Last transfer` line after a transfer; extending or truncating the completing `text` adds no debit; identical inputs give deep-equal results
    - _Requirements: 1.2, 1.5, 2.2, 2.3, 2.4, 2.5, 2.7, 3.3, 3.5, 3.7, 3.8, 3.9, 5.4, 5.9, 6.4_

- [ ] 4. Plant the eight broken-mode bugs
  - [ ] 4.1 Add broken-mode screens to `src/engine/screens.ts`
    - Long marketing balance (237 to 242 septets), `select_bank` with no `0`/`00`, `select_branch`, `account_type`, `Error. Session ended.` and the success text that echoes the PIN
    - _Requirements: 4.1, 4.3, 4.7_

  - [ ] 4.2 Add broken-mode transitions to `src/engine/step.ts`
    - `main` + `2` → bank → branch → account type → recipient → amount → PIN (6 screens, no confirm); `0` on `select_bank` is an invalid choice; non-digit amount → `END`; PIN step as last input reports `slowDelayMs`; no duplicate check and no `Last transfer` line; every other screen behaves as in fixed mode
    - _Requirements: 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.10_

  - [ ]* 4.3 Write broken-mode example tests in `src/engine/step.test.ts`
    - Balance 230 to 250 septets and `gsm7`; six send-flow screens in order; `select_bank` has no way back; letters on amount give `END`; PIN step reports `slowDelayMs`; no reply before the PIN contains the payee name; success contains the PIN; a repeat in a new session debits twice
    - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8_

- [ ] 5. Checkpoint - Engine complete
  - Run `pnpm typecheck` and `pnpm vitest run apps/haunted-bank`. Ensure all tests pass, ask the user if questions arise.

- [ ] 6. Build the Hono service
  - [ ] 6.1 Write `loadServiceConfig` in `src/server/env.ts`
    - Read `BANK_MODE` (default `fixed`), `SLOW_DELAY_MS`, `PORT` (default 3919, 1 to 65535) and `NODE_ENV` from a passed-in env record; empty means default; invalid returns `invalid_env` naming the variable, never the value
    - _Requirements: 7.4, 7.5_

  - [ ] 6.2 Write the ledger store in `src/server/ledger-store.ts`
    - `LedgerStore` interface (`snapshot`, `apply`, `reset`) and `createMemoryLedgerStore(seed)`
    - _Requirements: 6.5_

  - [ ] 6.3 Write `createApp(options)` in `src/server/app.ts`
    - `POST /ussd`: mode from `?mode=` or `defaultMode`; invalid mode → 200 `END Invalid mode. Use broken or fixed.` with no store touched; `decodeRequest` failure or non-synthetic phone → 200 `END Invalid request.`; otherwise `snapshot` → `handleUssdStep` (with injected `now`) → `apply` synchronously, then `await sleep(serverDelayMs)`, then `c.text(formatReply(reply), 200)`
    - One memory store per mode by default, injectable `stores`, `now` and `sleep`
    - Register `GET /__test/ledger` (no mode → `{ broken, fixed }`; valid mode → that state; invalid → 400 naming `mode`) and `POST /__test/reset` only inside `if (!options.production)`; no request-logging middleware
    - _Requirements: 6.5, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 8.10, 9.1, 9.2, 9.4, 9.5, 9.6_

  - [ ] 6.4 Write `src/server/main.ts` and the package entry `src/index.ts`
    - `main.ts`: `loadServiceConfig(process.env)`, throw with the error message on failure, `serve(...)`, log the single fixed line `Haunted Bank *919# is listening.`
    - `index.ts`: re-export the engine surface plus `createApp`, `loadServiceConfig`, `createMemoryLedgerStore` and their types
    - _Requirements: 7.4, 7.5, 8.6_

  - [ ] 6.5 Write the production-gate test in `src/server/app.test.ts`
    - With `production: true`, `GET /__test/ledger` and `POST /__test/reset` return 404, whatever `defaultMode` and other options are (required by `security.md`)
    - _Requirements: 9.3, 9.4_

  - [ ]* 6.6 Write service route and env tests
    - `app.test.ts` (injected `now` and recording `sleep`): `?mode=` selects the mode and its absence uses `defaultMode`; invalid `?mode=` leaves both stores unchanged; broken-mode debit leaves the fixed store unchanged and the reverse; missing field and non-synthetic phone give `END Invalid request.`; broken PIN step passes 11000 to `sleep`; debits persist across sessions; `/__test/ledger` with no, valid and invalid mode; `/__test/reset` resets both stores
    - `env.test.ts`: defaults when unset; each invalid variable fails naming the variable and not containing the supplied value
    - _Requirements: 7.4, 7.5, 8.3, 8.4, 8.5, 8.7, 8.8, 8.9, 8.10, 9.1, 9.2, 9.5, 9.6_

- [ ] 7. Write the shared property suite (Properties 1 to 6)
  - [ ] 7.1 Write test support in `src/testing/` and the suite loop in `src/properties.test.ts`
    - `arbitraries.ts` (`arbPayeeAccount`, `arbAmount` 1 to 25000, `arbPin`, `arbPinPair`, `arbCaller`, `arbWalkInput`, `arbRawText`, `arbScript`), `driver.ts` (`driveTransfer` by `screenId`, max 12 steps), `script.ts` (`runScript`, `summarizeScript` capped at 200 characters)
    - `properties.ts`: `PBT_PARAMS` (`seed: 919`, `numRuns: 100`), the `PropertyDef` type `{ number, title, evidenceKind, build(mode) }` and an initially empty `PROPERTY_DEFS`
    - `properties.test.ts`: for each def, `Property N holds on fixed mode` (`fc.assert`) and `Property N finds a counterexample on broken mode` (`fc.check(...).failed === true`), from the same definition
    - `src/testing/**` is never imported by `src/engine/**` or `src/server/**`
    - _Requirements: 17.1, 17.2, 17.3, 17.8_

  - [ ] 7.2 Write property test for screens fitting the limit
    - Add the Property 1 def to `PROPERTY_DEFS`, tagged `// Feature: haunted-bank, Property 1: Screens fit the limit`; evidence kind `over_length`
    - Run `pnpm vitest run apps/haunted-bank/src/properties.test.ts`: passes on fixed, fails on broken (walk `["1"]`)
    - **Property 1: Screens fit the limit**
    - **Validates: Requirements 5.1, 5.9, 10.1, 11.1**

  - [ ] 7.3 Write property test for a way back on every CON screen
    - Add the Property 2 def, tagged `// Feature: haunted-bank, Property 2: Every CON screen offers a way back`; evidence kind `no_way_back`
    - Passes on fixed, fails on broken (`select_bank`)
    - **Property 2: Every CON screen offers a way back**
    - **Validates: Requirements 2.6, 5.3, 12.1, 12.2**

  - [ ] 7.4 Write property test for valid, fast replies over HTTP
    - Add the Property 3 def (async), tagged `// Feature: haunted-bank, Property 3: Valid, fast replies over HTTP`; evidence kind `slow_reply`. Posts each script request to a fresh `createApp` via `app.request` at `POST /ussd?mode=<mode>`, checks `validateResponse`, and checks every delay recorded by the injected `sleep` is at most 2000 ms
    - Passes on fixed, fails on broken (PIN step requests 11000)
    - **Property 3: Valid, fast replies over HTTP**
    - **Validates: Requirements 1.6, 8.1, 8.2, 13.1, 13.2, 13.3**

  - [ ] 7.5 Write property test for amount and payee shown before the PIN prompt
    - Add the Property 4 def, tagged `// Feature: haunted-bank, Property 4: Amount and payee shown right before the PIN prompt`; evidence kind `unclear_confirmation`
    - Passes on fixed, fails on broken (amount screen precedes the PIN)
    - **Property 4: Amount and payee shown right before the PIN prompt**
    - **Validates: Requirements 5.6, 14.1**

  - [ ] 7.6 Write property test for one debit per transfer across redials
    - Add the Property 5 def, tagged `// Feature: haunted-bank, Property 5: One debit per transfer, however many redials`; evidence kind `double_charge`. 1 to 3 repeats in new sessions, total elapsed time below `duplicateWindowMs`; exactly one matching debit and balance `startingBalanceNaira - amount`
    - Passes on fixed, fails on broken (second debit)
    - **Property 5: One debit per transfer, however many redials**
    - **Validates: Requirements 3.10, 5.8, 6.3, 15.1, 15.2**

  - [ ] 7.7 Write property test for PIN non-interference (sub-check 6a)
    - Add the Property 6a def, tagged `// Feature: haunted-bank, Property 6a: PIN non-interference`; evidence kind `pin_exposed`. Same plan with two distinct PINs gives deep-equal reply sequences, including the PIN-step reply
    - Passes on fixed, fails on broken (success reply echoes the PIN)
    - **Property 6: The PIN never reaches the screen (sub-check 6a)**
    - **Validates: Requirements 5.7, 16.1, 17.9**

  - [ ] 7.8 Write property test for no literal PIN echo (sub-check 6b)
    - Add the Property 6b def, tagged `// Feature: haunted-bank, Property 6b: No literal PIN echo`; evidence kind `pin_exposed`. Filter out PINs that are substrings of the formatted amount, formatted starting or final balance, or the caller or payee account numbers; no reply contains the PIN
    - Passes on fixed, fails on broken
    - **Property 6: The PIN never reaches the screen (sub-check 6b)**
    - **Validates: Requirements 5.7, 16.2, 17.9**

- [ ] 8. Generate and commit the PBT matrix artifact, then add the drift test
  - [ ] 8.1 Write `runMatrix(seed, numRuns)` in `src/testing/matrix.ts`
    - Run `fc.check` for every `PROPERTY_DEFS` entry on both modes; merge 6a and 6b into one Property 6 entry whose `broken` is `"failed"` when either fails; fill `property`, `title`, `evidenceKind`, `fixed`, `broken`, `seed`, `numRuns`, `counterexample` (via `summarizeScript`, at most 200 characters, `null` when broken passes)
    - Compute `failingPropertyCount` (properties failed on broken mode) and `notCaughtByPbt` (kinds in `PLANTED_BUGS` with no failing property); `schemaVersion: 1`
    - _Requirements: 17.4, 17.5, 17.6, 17.10_

  - [ ] 8.2 Write the matrix writer and generate `apps/haunted-bank/results/pbt-broken-mode.json`
    - In `src/matrix.test.ts`, add `it.runIf(import.meta.env.MODE === "pbt-matrix")` that calls `runMatrix(919, 100)` and writes the file with two-space JSON and a trailing newline; reference `vite/client` types for `import.meta.env`
    - Run `pnpm --filter @ghost-callers/haunted-bank pbt:matrix` and check the file records `failingPropertyCount: 6` and `notCaughtByPbt: ["deep_menu", "input_kills_session"]` (the failure count for the PBT vs Ghost Callers matrix); if not, fix the engine or property, not the expectation
    - Commit the artifact on its own (for example `test: record PBT matrix for haunted bank broken mode`)
    - _Requirements: 17.4, 17.5, 17.6, 17.10_

  - [ ] 8.3 Write the drift test in `src/matrix.test.ts`
    - Outside `pbt-matrix` mode, run `runMatrix(919, 100)` and compare each property's `fixed` and `broken` with the committed file, failing with `Property N differs from results/pbt-broken-mode.json`; also compare `failingPropertyCount` and `notCaughtByPbt`; do not compare counterexample text
    - Assert every MSISDN-shaped string in the file passes `isSyntheticMsisdn`
    - Run `pnpm vitest run apps/haunted-bank` to confirm it passes against the committed file
    - _Requirements: 17.6, 17.7, 17.8_

- [ ] 9. Final checkpoint - Ensure all tests pass
  - From the repo root, run `pnpm typecheck` and `pnpm test`. Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional example tests and can be skipped for a faster MVP.
- The property tests (7.2 to 7.8), the import-purity test (3.3), the production-gate test (6.5) and the drift test (8.3) are not marked optional: Requirement 17, `security.md` and the product rule "never cut property tests" require them, and the matrix artifact depends on the property definitions.
- The matrix artifact (8.2) is generated and committed before the drift test (8.3) and the final checkpoint (9), so the drift test always has a committed file to compare against.
- `deep_menu` and `input_kills_session` are expected in `notCaughtByPbt`; they are the bugs left for the AI callers to find.
- Every test runs offline and deterministically: no network, no LLM, no real timers. Use `pnpm vitest run apps/haunted-bank`, never watch mode.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1"] },
    { "id": 1, "tasks": ["2.1", "2.2"] },
    { "id": 2, "tasks": ["2.3"] },
    { "id": 3, "tasks": ["2.4", "3.1"] },
    { "id": 4, "tasks": ["3.2"] },
    { "id": 5, "tasks": ["3.3", "3.4"] },
    { "id": 6, "tasks": ["4.1"] },
    { "id": 7, "tasks": ["4.2"] },
    { "id": 8, "tasks": ["4.3"] },
    { "id": 9, "tasks": ["5"] },
    { "id": 10, "tasks": ["6.1", "6.2"] },
    { "id": 11, "tasks": ["6.3"] },
    { "id": 12, "tasks": ["6.4"] },
    { "id": 13, "tasks": ["6.5"] },
    { "id": 14, "tasks": ["6.6", "7.1"] },
    { "id": 15, "tasks": ["7.2"] },
    { "id": 16, "tasks": ["7.3"] },
    { "id": 17, "tasks": ["7.4"] },
    { "id": 18, "tasks": ["7.5"] },
    { "id": 19, "tasks": ["7.6"] },
    { "id": 20, "tasks": ["7.7"] },
    { "id": 21, "tasks": ["7.8"] },
    { "id": 22, "tasks": ["8.1"] },
    { "id": 23, "tasks": ["8.2"] },
    { "id": 24, "tasks": ["8.3"] },
    { "id": 25, "tasks": ["9"] }
  ]
}
```
