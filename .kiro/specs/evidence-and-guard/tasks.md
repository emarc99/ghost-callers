# Implementation Plan: Evidence and Guard

## Overview

Build the scoring chain bottom-up, in TypeScript (ESM, `NodeNext`, `.js` import extensions, `import type` for type-only symbols, `noUncheckedIndexedAccess` narrowed without `!`): the evidence kinds and types, `collectEvidence` with the service-agnostic Path_Depth stack, the guard and its mandatory Guard Soundness property, the report with endings and the bug receipt, the persona `recipientName` fact, and finally the `ghost-callers` CLI that wires them together. Each new package is scaffolded inside the first task that needs it. No external dependency is added, so the `catalog:` block of `pnpm-workspace.yaml` stays unchanged; `vitest`, `fast-check` and `@types/node` come from the root devDependencies.

Tests are core example tests plus one property test, Guard Soundness (task 3.3), which is required. All tests run offline under `pnpm test` or `pnpm vitest run <path>`, never in watch mode, from the repo root in PowerShell.

## Tasks

- [ ] 1. Evidence package scaffold, kinds, types and measurement helpers
  - Suggested commit: `feat(evidence): add evidence kinds, types and Path_Depth helpers`
  - [ ] 1.1 Scaffold `packages/evidence`
    - `package.json` as in the design: name `@ghost-callers/evidence`, `"type": "module"`, `"private": true`, `"license": "MIT"`, `exports["."]` with conditions in the order `@ghost-callers/source` → `./src/index.ts`, `types` → `./dist/index.d.ts`, `default` → `./dist/index.js`; scripts `"typecheck": "tsc --noEmit"` and `"build": "tsc -p tsconfig.build.json"`; dependencies exactly `@ghost-callers/protocol`, `@ghost-callers/phone` and `@ghost-callers/callers`, each `workspace:*`
    - `tsconfig.json` (extends `../../tsconfig.base.json`, `include: ["src"]`, `noEmit: true`) and `tsconfig.build.json` (extends `./tsconfig.json`, `noEmit: false`, `rootDir: "src"`, `outDir: "dist"`, excludes `src/**/*.test.ts` and `src/testing/**`, `customConditions: []`), mirroring `packages/callers`
    - Placeholder `src/index.ts` (`export {};`); run `pnpm install` so the workspace links the package
    - _Requirements: 1.1, 1.7, 1.8_
  - [ ] 1.2 Write `src/kinds.ts` and `src/types.ts`
    - `EVIDENCE_KINDS` (the ten kinds in the Evidence_Kind_List order, `as const`), `EvidenceKind`, `isEvidenceKind(value)` true for exactly those ten strings
    - `LedgerDebit` (`id`, `phoneNumber`, `recipientAccount`, `amountNaira`, `sessionId`) and `LedgerSnapshot` (`debits`), shaped so the bank's `Debit` and one mode's `LedgerState` are assignable without importing the bank
    - The `EvidenceItem` discriminated union exactly as in the design: base fields `id`, `kind`, `stepIndex`, `sessionId`, `summary` plus each kind's measured values (`length`/`limit`/`encoding`, `serverMs`, `elapsedSessionMs`, `depth`/`tolerance`, `previousStepIndex`, `amountShown`/`recipientShown`, `debits`, `outcome`)
    - _Requirements: 2.1, 2.2, 3.2, 8.1_
  - [ ] 1.3 Write the internal helpers in `src/measure.ts`
    - `pinMask` (Standalone_Digit_Run of the `pin` fact → `****`, text unchanged without a non-empty pin), `screenLabel` (first non-empty line, trimmed, 40 code points, PIN-masked, or `(blank)`), `wireAmount` (`NGN 5,000`), `holdsStandaloneDigitRun`, `offeredOptions`, `isSelectionScreen`, `isAcceptedInput` (uses protocol's `classifyInput` for `0`/`00`)
    - `pathDepths(sessionRecords)`: the navigation stack over a Session's `CON` records with the design's five rules in order (reset on Root_Screen, re-show incl. one added or removed hint line, revisit cut to first occurrence, `classifyInput` back/exit pop when the path holds more than one text, else forward); `END`/`null` records get no depth; never reads `StepRecord.menuDepth`
    - Runtime rules for every Pure_Package file: only ECMAScript built-ins and root entries of workspace packages; no `node:*`, `fetch`, `process`, `Date.now`, `setTimeout`, `Math.random` or DOM API; no import from `@ghost-callers/callers/openai`, `/personas`, `@ghost-callers/phone/gateway`, any app or `src/testing/`; no `*919#` wording in any reader
    - _Requirements: 1.5, 1.6, 6.2, 7.4, 7.5_

- [ ] 2. `collectEvidence` with the Path_Depth navigation stack
  - Suggested commit: `feat(evidence): collect numbered, frozen evidence from a visit trace`
  - [ ] 2.1 Implement `collectEvidence(trace, persona, ledgerSnapshot?)` in `src/collect.ts` and wire `src/index.ts`
    - Lens filter first: measure only kinds in `persona.lens.evidenceKinds`, ignoring entries that are not Evidence_Kinds; read only `steps`, `goal`, `phoneNumber`, `outcome`, the Lens and the snapshot, never a thought, `decision`, `finalThought`, `decisionFailures` or a draft
    - Per record: `over_length` (`screen.overLimit`, unit `septets`/`UCS-2 units`), `no_way_back` (`CON` and `!wayBack.offersWayBack`), both recorded only at the first step with the same `screenText`; `slow_reply` (`replyLate`, seconds to one decimal); `session_timeout` (`status === "expired"`, Screen_Label from the previous step when the expired screen is empty); `input_kills_session` (input step, `END`, not a Goal_Match, input not an Accepted_Input for the previous screen); `pin_exposed` (at or after the first input equal to the PIN, once per distinct `screenText`)
    - Per Session: `deep_menu` from `pathDepths` against `lens.menuDepthTolerance`, one item anchored at the first exceeding step holding the highest depth and the tolerance; `unclear_confirmation` at the first PIN_Prompt when no screen so far is Amount_Shown or none is Recipient_Shown, skipped when the goal lacks `amount` or lacks both `recipientName` and `recipientAccount`
    - Per visit: `double_charge` from Visit_Debits only (this `phoneNumber`, this trace's sessions), grouped by `recipientAccount` + `amountNaira`, groups of two or more anchored at the last step, none without a snapshot; `goal_not_completed` at the last step unless the outcome is `goal_reached`, `decision_failed`, `llm_error` or `phone_rejected`
    - Every summary uses the exact templates in Requirements 4 to 8, filled from Step_Record values, Screen_Labels and Wire_Amounts, quoting no caller input, through `pinMask`; every limit comes from the record or the Lens, no constant of its own
    - Sort by Anchor_Step, then `EVIDENCE_KINDS` position, then discovery order; assign `E1..En`; deep-freeze the list and every item with `Object.freeze`; never throw (an empty trace gives an empty frozen list)
    - `src/index.ts` re-exports the kinds, the types (`export type`) and `collectEvidence`, plus `pinMask`, `screenLabel` and `wireAmount` so the report uses the same PIN_Mask, Screen_Label and Wire_Amount definitions; nothing from `src/testing/`
    - _Requirements: 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 7.2, 7.3, 7.4, 7.5, 8.2, 8.3, 8.4, 8.5, 8.6_
  - [ ] 2.2 Write trace fixtures in `src/testing/traces.ts`
    - A `record(...)` builder that fills a `StepRecord` from `input`, `screenText`, `replyKind`, `sessionId` and timing fields, computing `screen` with protocol's `measureScreen` and `wayBack` with `detectWayBack`; a `trace(...)` builder for a `VisitTrace`; a test persona whose Lens lists all ten kinds with tolerance 4, using a synthetic number such as `+2348000000010`
    - Screen texts copied from `apps/haunted-bank/src/engine/screens.ts` (packages never import apps): the broken and fixed main menu, balance screens, `Select bank`, branch, account type, recipient, amount, confirm, `Enter your 4-digit PIN` and the success `END` screen with and without the PIN echo
    - Hand-built paths: broken send-money with and without Mama Ngozi's balance check, fixed send-money with the balance check, an offers-then-back detour, and a hint-line re-show after invalid input
    - Synthetic data only: `ADA OKAFOR`, account `0000000001`, PIN `1234`, `NGN 5,000` on the wire; never imported by runtime source
    - _Requirements: 17.5, 18.1_
  - [ ] 2.3 Write example tests in `src/collect.test.ts` and `src/kinds.test.ts`
    - Path_Depth: broken send-money reaches depth 6 at tolerance 4 and gives one `deep_menu` (`depth` 6, `tolerance` 4) anchored at the PIN step; fixed send-money with the balance check reaches depth 4 and gives no `deep_menu`; Mama Ngozi's balance check and `0` back to the main menu reset the stack, so the broken path with the balance detour still scores 6, not 8; the offers-then-back detour cuts the stack (rule 3); a re-shown screen with one added hint line keeps the depth (rule 2); assert `pathDepths` values directly as well
    - One show and one don't-show case per kind: broken balance screen (`over_length`), `Select bank` (`no_way_back`), PIN-before-payee (`unclear_confirmation` with the `{missing}` text), PIN echo on the success screen (`pin_exposed`, summary masked as `****`), two debits after a redial (`double_charge`, debits from another number or session ignored, none without a snapshot), late reply (`slow_reply`), expired with an empty screen (label from the previous step), an `END` after an unoffered option (`input_kills_session`), and each outcome bucket for `goal_not_completed` with the three inconclusive outcomes recording none
    - The fixed-mode screens and paths produce none of `over_length`, `no_way_back`, `deep_menu`, `unclear_confirmation`, `pin_exposed` or `double_charge`
    - Lens filter (a kind outside the Lens is never recorded, a non-kind entry is ignored), id order `E1..En` by step then kind order, `Object.isFrozen` on the list, an item and a nested `debits` list, determinism (deep-equal on a repeat call) and `JSON.parse(JSON.stringify(list))` round trip
    - `kinds.test.ts`: `isEvidenceKind` is true for the ten kinds and false for `confusing_wording`, `""` and `OVER_LENGTH`
    - _Requirements: 2.2, 3.4, 3.5, 3.6, 3.7, 4.1, 4.2, 4.3, 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 7.2, 7.3, 7.4, 7.5, 8.2, 8.3, 8.4, 8.5, 8.6, 18.2, 18.3_

- [ ] 3. Guard: the five-row rule table and Guard Soundness
  - Suggested commit: `feat(guard): judge complaints with the five-row rule table`
  - [ ] 3.1 Scaffold `packages/guard` and implement `applyGuard`
    - Same package shape as task 1.1, named `@ghost-callers/guard`, with exactly one dependency `"@ghost-callers/evidence": "workspace:*"`; run `pnpm install`
    - `src/types.ts`: `Complaint`, `Rule`, `Haunting` (`rule: 5`, attached `evidence`), `Whisper` (`rule: 1 | 2 | 3 | 4`, `reason`), `Verdict` as in the design
    - `src/guard.ts`: `applyGuard(complaints, evidence)` returns one Verdict per complaint in order, checking rows 1 to 5 in order with the exact reason templates: `cites no measurement`; `cites {ids}, which was never measured` / `were never measured`; `'{Kind_Label}' isn't measurable`; `cites {id} ({kind}), ...` with `which doesn't show {Claimed_Kind}` / `which don't show`; rule 5 attaches every matching item in cite order, unchanged
    - Claimed_Kind normalization (lowercase, non-`[a-z0-9]` runs to `_`, trim `_`, empty → null), Kind_Label (`_` → space, `unspecified` for null), ids in cite order and each once in every reason
    - `PROVABLE_BY_SAME_KIND ... as const satisfies Record<EvidenceKind, true>` so a new kind in `kinds.ts` fails the typecheck; matching is `isEvidenceKind(claimed)` then `item.kind === claimed`
    - Pure: reads only `cites` and `kind`, never `text`; no LLM, network, randomness or clock; mutates nothing and creates no evidence; `src/index.ts` exports `applyGuard` and the types
    - _Requirements: 1.2, 1.5, 1.6, 1.7, 1.8, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 10.1, 10.2, 10.3, 10.4_
  - [ ] 3.2 Write example tests in `src/guard.test.ts`
    - One example per row with the exact reasons `cites no measurement`, `cites E12, which was never measured`, `'confusing wording' isn't measurable` and `cites E3 (over_length), which doesn't show no_way_back`, plus the plural forms of rows 2 and 4
    - Mixed citations: an unknown id and a wrong-kind id cited beside a matching id give a Haunting with rule 5 and only the matching item attached
    - Claimed_Kind spellings such as `No Way Back` and `no-way-back` match `no_way_back`; a null kind gives `'unspecified' isn't measurable`
    - Inputs left unmodified (deep-equal before and after, frozen evidence from `collectEvidence` accepted) and deep-equal verdicts on a repeat call
    - _Requirements: 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 10.2, 10.3, 10.4, 18.4_
  - [ ] 3.3 Write the Guard Soundness property test (required)
    - **Property 1: Guard Soundness**
    - Generators in `src/testing/arbitraries.ts`: evidence lists with distinct ids and kinds drawn from `EVIDENCE_KINDS`; complaints whose `cites` mix existing ids, absent ids and ids of other kinds, and whose `kind` is an Evidence_Kind, a decorated spelling of one, an unmeasurable label or null
    - In `src/guard.test.ts`, tagged `// Feature: evidence-and-guard, Property 1: Guard Soundness`; one `fc.assert` with a fixed `seed` and `numRuns: 100` or more; expected verdict computed independently from the generated data: a Haunting if and only if some cited id equals the `id` of an item whose `kind` equals the Claimed_Kind, otherwise a Whisper with a non-empty reason; verdict order matches complaint order and none is dropped
    - Never loosen the property, lower the case count or narrow the generators to make a run pass
    - **Validates: Requirements 10.5, 10.6, 9.1, 9.7, 10.3, 18.5**

- [ ] 4. Checkpoint - Evidence and guard complete
  - Run `pnpm typecheck` and `pnpm vitest run packages/evidence packages/guard`. Ensure all tests pass, ask the user if questions arise.

- [ ] 5. Report: RunReport, endings and the bug receipt
  - Suggested commit: `feat(report): build run reports, epitaphs and bug receipts`
  - [ ] 5.1 Scaffold `packages/report` and write `src/types.ts`
    - Same package shape as task 1.1, named `@ghost-callers/report`, with dependencies only among `@ghost-callers/protocol`, `phone`, `callers`, `evidence` and `guard` (`workspace:*`); run `pnpm install`
    - `RunTarget`, `Ending` (`tombstone` / `exorcised` / `inconclusive`), `RunReport` (`schemaVersion: 1` and every field in the design) and `ReportInput` as in the design
    - _Requirements: 1.3, 1.5, 1.6, 1.7, 1.8, 11.2_
  - [ ] 5.2 Write the endings in `src/endings.ts`
    - Two fixed phrase tables keyed exhaustively with `satisfies`: the six Visit_Outcomes of Requirement 12.7 (`expired` → `timed out`, `dropped` → `lost the line`, ...) and the ten Evidence_Kinds, each phrase describing what the service did, none mocking the caller
    - At least one Haunting → `tombstone` with `Here lies {name}, who {goal clause} but {cause clause}.`; goal clause `sent {₦amount}` / `tried to send {₦amount}` or `reached the goal` / `tried to reach the goal`; cause clause from the outcome phrase plus ` at '{Screen_Label}'` (last non-empty screen) when the goal was not reached and the outcome is not inconclusive, else the first Haunting's Claimed_Kind phrase; epitaph passed through `pinMask`
    - Naira_Amount `₦5,000` with comma thousands, no space or kobo (`Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", maximumFractionDigits: 0 })` per `persona-voice.md`, checked against the expected string)
    - No Haunting and not inconclusive → `exorcised` with stamp `LINE EXORCISED · 0 HAUNTINGS` and rest line `Transfer cleared. This caller rests in peace.` (goal reached and an `amount` fact) or `This caller rests in peace.`; no Haunting and inconclusive → `inconclusive` with `This run was inconclusive. No verdict.`
    - _Requirements: 12.1, 12.2, 12.3, 12.4, 12.5, 12.6, 12.7, 12.8, 12.9, 12.10_
  - [ ] 5.3 Implement `buildReport(input)` in `src/report.ts` and wire `src/index.ts`
    - Copies the inputs into a `RunReport`, sets `ledgerDebits` to the snapshot's debits or null, counts `hauntings` and `whispers` from the verdicts, sets `goalReached` and `outcome` from the trace and the Ending from `endings.ts`
    - Plain JSON only (no `undefined`, `NaN`, `Infinity` or function; optional fields omitted), no clock, randomness, I/O or timestamp; holds no API key, LLM base URL, model, header, or callback URL userinfo, query or fragment; never throws
    - `src/index.ts` exports `buildReport`, `formatBugReceiptMarkdown` (task 5.4) and the types
    - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.7, 11.8_
  - [ ] 5.4 Implement `formatBugReceiptMarkdown(haunting, trace)` in `src/receipt.ts`
    - Starts with `## {kind}: {summary}` from the first attached item and ends with `Found by Ghost Callers. No receipt, no haunting.`
    - Holds `personaId`, `phoneNumber`, `serviceCode`, `seed`, the dial chain (`serviceCode` then each input of the Anchor_Step's Session up to and including it, joined with ` → `, inputs equal to the PIN written `****`), elapsed session time (`elapsedSessionMs` in seconds, one decimal), the Anchor_Step's screen text, one `{id} {kind}: {summary}` line per attached item, and the complaint text as a block quote under `Caller's words`
    - `double_charge` adds a `Ledger proof` section listing each debit's `id`, Wire_Amount, `recipientAccount` and `sessionId`
    - Screen text in a fenced block whose backtick fence is longer than any backtick run in the text; screen text, summaries and complaint text through `pinMask`; screen text copied as received; no `₦` added; deterministic for the same inputs
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8_
  - [ ] 5.5 Write example tests in `src/report.test.ts`
    - Build a report from a hand-built broken-mode trace (reuse the shape of the evidence fixtures inline or in `src/testing/`), real `collectEvidence` and `applyGuard`, and a stub `DraftReport`; check `hauntings`/`whispers` counts, `ledgerDebits` null vs list, and that `JSON.parse(JSON.stringify(report))` deep-equals the report
    - Offline re-scoring: `collectEvidence` on the parsed `trace`, `persona` and `ledgerDebits` reproduces `evidence`, and `applyGuard` on the parsed `draft.complaints` and `evidence` reproduces `verdicts`
    - Each ending: the Mama Ngozi PIN-timeout epitaph `Here lies Mama Ngozi, who tried to send ₦5,000 but timed out at 'Enter your 4-digit PIN'.`, a goal-reached tombstone using the first Haunting's kind phrase, the exorcised stamp with both rest lines, and the inconclusive line; an epitaph never shows the raw PIN
    - _Requirements: 11.3, 11.4, 11.5, 11.6, 12.1, 12.2, 12.3, 12.4, 12.7, 12.8, 12.10, 18.6_
  - [ ] 5.6 Write example tests in `src/receipt.test.ts`
    - Heading, closing line, persona id, phone number, service code, seed, dial chain with `****` for the PIN input, elapsed time to one decimal, evidence lines and the `Caller's words` block quote
    - PIN masking in the screen text, summaries and complaint text; a screen text holding a run of five backticks gets a fence of at least six; the `double_charge` `Ledger proof` section with `NGN 5,000`; the same inputs give the same string
    - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 18.6_

- [ ] 6. Add the `recipientName` persona fact
  - Suggested commit: `feat(callers): add recipientName fact to the shipped personas`
  - In `packages/callers/personas/mama-ngozi.json`, `musa.json` and `chidi.json`, set `goal.facts` to exactly `recipientAccount` `0000000001`, `recipientName` `ADA OKAFOR`, `amount` `5000` and `pin` `1234`; change nothing else in the files
  - In `packages/callers/src/personas.test.ts`, update the pinned `facts` objects (the shared goal and Mama Ngozi's goal) to the four-fact list
  - In `.kiro/specs/caller-engine/requirements.md`, rewrite Requirement 5.9 to list the four facts, and update the `facts` line of the `mama-ngozi.json` listing in `.kiro/specs/caller-engine/design.md` to match; change nothing else in those spec files
  - Run `pnpm vitest run packages/callers` and confirm the persona and schema tests pass
  - _Requirements: 7.1_

- [ ] 7. CLI arguments, environment and exit codes
  - Suggested commit: `feat(cli): parse haunt arguments and map failures to exit codes`
  - [ ] 7.1 Scaffold `apps/cli`
    - `package.json` named `@ghost-callers/cli` with the task 1.1 shape plus `"bin": { "ghost-callers": "./dist/bin.js" }`; dependencies `@ghost-callers/protocol`, `phone`, `callers`, `evidence`, `guard` and `report` (`workspace:*`); `@ghost-callers/haunted-bank` (`workspace:*`) only under `devDependencies`
    - The two-tsconfig layout from task 1.1; placeholder `src/index.ts`; run `pnpm install`
    - _Requirements: 1.4, 1.7, 1.8_
  - [ ] 7.2 Write `parseArgs` and `overlayEnv` in `src/args.ts`
    - `ghost-callers haunt <url> --caller <id> [--seed <n>] [--service-code <code>] [--ledger-url <url>] [--fail-on-haunting] [--out <file.json>]`; `--help`/`-h` returns a help result; `--seed` defaults to 1 and must be decimal digits within 0 to 4294967295; `--service-code` defaults to `*919#`; `--ledger-url` must be an absolute `http:`/`https:` URL
    - Unknown option, missing value, missing required argument, extra positional or a subcommand other than `haunt` return a usage error with one fixed message (never echoing the URL); one `USAGE` constant
    - `overlayEnv(processEnv, fileVars)` returns a copy that adds `.env` values only for names the process environment doesn't set
    - _Requirements: 14.1, 14.4, 14.6, 14.7, 14.9, 15.2, 17.1_
  - [ ] 7.3 Write the front half of `runCli(deps)` in `src/cli.ts`
    - `CliDeps` as in the design; `runCli` never throws and returns the exit code; help → usage text on stdout, exit 0; usage error → the fixed message and the usage line on stderr, exit 2, no request
    - In order: `llmConfigFromEnv(deps.env)` (error code, field name and fixed message on stderr, exit 2); `deps.loadPersonas()` (failure is a Run_Failure, exit 1); `--caller` must match a loaded id, else exit 2 naming the available ids; `personaPhoneConfig` with the seed and service code must pass `validatePhoneConfig` (exit 2); `createGatewayAdapter` with `deps.fetch`, `deps.now` and `GATEWAY_TIMEOUT_MS = 30000` defined once (an `invalid_url` error is a usage error, exit 2)
    - One `exitCodeFor({ runFailure, hauntings, failOnHaunting })` helper: run failure → 1, else 3 only with `--fail-on-haunting` and at least one Haunting, else 0
    - Every stderr/stdout line is fixed text, error codes, field names, persona ids or report values; never a key, LLM base URL, model, header, callback URL or ledger URL
    - _Requirements: 14.2, 14.3, 14.5, 14.7, 14.8, 14.9, 15.1, 15.3, 16.1, 16.2, 16.3, 16.4, 16.6, 17.1, 17.2, 17.4_
  - [ ] 7.4 Write `src/bin.ts`
    - Starts with `#!/usr/bin/env node`; the only file that reads process values: reads `.env` from the working directory when present (`node:fs` + `node:util` `parseEnv`), applies `overlayEnv` to a copy of `process.env`, builds `CliDeps` (`globalThis.fetch`, `performance.now`, `loadPersonas` from `@ghost-callers/callers/personas`, a `node:fs/promises` writer, `console.log`/`console.error`), awaits `runCli` and sets `process.exitCode`
    - _Requirements: 1.4, 15.2, 17.4_
  - [ ] 7.5 Write example tests in `src/args.test.ts`
    - `parseArgs`: defaults, each usage-error shape, seed bounds (`0`, `4294967295` accepted; `-1`, `4294967296`, `1.5`, `0x1` rejected), `--help`/`-h`; `overlayEnv` keeps the process value when both set a name
    - `runCli` with a recording `fetch` stub and a plain `env` object: every usage error exits 2 with zero fetch calls; a missing `GHOST_LLM_*` variable exits 2 naming the field, with zero fetch calls; an unknown `--caller` exits 2 and names `chidi`, `mama-ngozi`, `musa`; a non-http callback URL exits 2; `--help` exits 0 with the usage on stdout
    - _Requirements: 14.1, 14.4, 14.7, 14.8, 14.9, 15.2, 16.3, 18.1, 18.7_

- [ ] 8. CLI run pipeline with an end-to-end test against the haunted bank
  - Suggested commit: `feat(cli): run visit, ledger diff, evidence, guard and report end to end`
  - [ ] 8.1 Complete the pipeline in `src/cli.ts` and wire `src/index.ts`
    - After task 7.3's checks: build the LLM client with `createOpenAiCompatibleClient(config, { fetch: deps.fetch })`; with `--ledger-url`, GET the ledger before the visit; `runVisit` with the persona's Phone_Config, the gateway and the client; GET the ledger again; snapshot = debits of the second response whose `id` is absent from the first
    - A ledger request that rejects, times out, answers outside 200 to 299 or lacks a `debits` list of Ledger_Debits is a Run_Failure (exit 1); without `--ledger-url` and with `double_charge` in the Lens, write a stderr note that `double_charge` is not measured and pass null
    - `collectEvidence` → `draftReport` with the evidence (an error is a Run_Failure) → `applyGuard(draft.complaints, evidence)` → `buildReport`; the `RunTarget` holds the service code, the callback URL's origin + path (no userinfo, query or fragment) and `mode` from the `mode` query value when it is `broken` or `fixed`, else null
    - Stdout: the outcome, one line per Haunting (Claimed_Kind, complaint text, attached `{id} {kind}: {summary}` lines), one line per Whisper (its reason), and the Ending (stamp and rest line, epitaph or inconclusive line); `--out` writes the `RunReport` as `JSON.stringify(report, null, 2) + "\n"` (a write failure is a Run_Failure)
    - An inconclusive outcome prints the summary and writes `--out`, then exits 1; the exit code comes from `exitCodeFor`, so a run failure outranks a haunting
    - USSD requests go only to the callback URL, ledger requests only to the ledger URL, LLM requests only to the configured base URL
    - `src/index.ts` exports `runCli` and `CliDeps` only, no process values
    - _Requirements: 15.1, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 16.1, 16.2, 16.4, 16.5, 16.6, 17.2, 17.3_
  - [ ] 8.2 Write the end-to-end tests in `src/cli.test.ts`
    - In process, no socket: `createApp` from `@ghost-callers/haunted-bank` with `production: false`, a fake clock for its `now`, and a `sleep` that advances the same clock; one injected `fetch` routes the callback URL and the ledger URL to `app.fetch(new Request(...))` and the LLM base URL to a scripted chat-completions responder; the CLI's `now` reads the same fake clock; `env` is a plain object with a fake base URL, model and a key such as `fake-llm-key`
    - The scripted LLM answers decision turns from a keyword table over the latest `Screen:` text (wording read from `apps/haunted-bank/src/engine/screens.ts`: menu → `2`, bank/branch/account type → `1`, recipient → `0000000001`, amount → `5000`, confirm → `1`, PIN → `1234`), and answers the report turn with one complaint per `{id} {kind}:` line in the prompt, citing that id with that kind
    - `haunt <url>?mode=broken --caller mama-ngozi --ledger-url <ledger>?mode=broken --fail-on-haunting --out <file>` exits 3; the same run without `--fail-on-haunting` exits 0; `?mode=fixed` with the flag exits 0 and prints `LINE EXORCISED · 0 HAUNTINGS` (assert `goal_reached`; if the default seed drops the line, pin a seed that doesn't and say so in a comment)
    - The `--out` text captured by the injected writer is two-space JSON with a trailing newline whose `target.url` has no query; captured stdout and stderr hold none of the fake key, LLM base URL, model, callback URL or ledger URL
    - One ledger request answering 500 exits 1; one run whose scripted LLM answers only prose (`decision_failed`) prints the summary, writes `--out` and exits 1 even with hauntings present
    - _Requirements: 15.4, 15.5, 15.7, 15.8, 15.9, 16.1, 16.2, 16.4, 16.5, 16.6, 17.2, 17.3, 17.5, 18.1, 18.7_

- [ ] 9. Final checkpoint - Ensure all tests pass
  - From the repo root in PowerShell, run `pnpm typecheck`, `pnpm test` and `pnpm build`. Ensure all tests pass, ask the user if questions arise.

## Notes

- No sub-task is optional. The only property test is Guard Soundness (task 3.3), which is required and must keep its fixed seed, at least 100 runs and its generators (Requirement 10.6, `guard-principle.md`). Every other test is an example test (Requirement 18.8).
- No task adds manifest, `package.json`-shape, exports-map, tsconfig or import-purity meta-tests. Requirements 1.1 to 1.8 are met by the scaffolds and the import rules stated in tasks 1.3, 3.1 and 5.1.
- Task 2.1 re-exports `pinMask`, `screenLabel` and `wireAmount` from the evidence root entry, so the report shares one definition of PIN_Mask, Screen_Label and Wire_Amount instead of a copy. The design lists these as internal helpers; this is the only export it doesn't name.
- Evidence fixtures copy the bank's screen texts because packages never import apps. Only the CLI imports `apps/haunted-bank`, as a devDependency, in `cli.test.ts`.
- Task 6 changes caller-engine spec text (Requirement 5.9 and the persona listing) as decided in this spec's introduction; the caller-engine tasks file is left as a historical record.
- `input_kills_session` stays unreachable for the shipped callers (inputs are `0`-`9` and `#`, and no shipped Lens lists it); task 2.3 covers it with a hand-built trace only.
- Several tasks run `pnpm install`, which rewrites `pnpm-lock.yaml`; the dependency graph keeps them in separate waves.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3", "2.2"] },
    { "id": 2, "tasks": ["2.1"] },
    { "id": 3, "tasks": ["2.3", "3.1"] },
    { "id": 4, "tasks": ["3.2"] },
    { "id": 5, "tasks": ["3.3"] },
    { "id": 6, "tasks": ["4"] },
    { "id": 7, "tasks": ["5.1", "6"] },
    { "id": 8, "tasks": ["5.2", "5.4", "7.1"] },
    { "id": 9, "tasks": ["5.3", "7.2"] },
    { "id": 10, "tasks": ["5.5", "5.6", "7.3"] },
    { "id": 11, "tasks": ["7.4", "7.5"] },
    { "id": 12, "tasks": ["8.1"] },
    { "id": 13, "tasks": ["8.2"] },
    { "id": 14, "tasks": ["9"] }
  ]
}
```
