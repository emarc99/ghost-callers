# Implementation Plan: ci-haunting

## Overview

The work splits into three top-level tasks. Task 1 creates `.github/workflows/haunt.yml` with its triggers, permissions, concurrency, workflow-level model variable and the secret-free `verify` job. Task 2 adds `scripts/haunt-summary.mjs`, its tests and the root `@ghost-callers/report` dependency. Task 3 adds the `live-haunt` job, which calls the summary script, and ends with a local verification pass.

Task 1 and task 2 touch no common file and can run in parallel. Task 3 needs both: it edits the workflow file task 1 creates and invokes the script task 2 delivers.

The language is JavaScript (ESM `.mjs`) for the script and its tests, YAML and bash for the workflow. The script is plain Node like `eval/score.mjs`, outside every `tsconfig.json`, so `pnpm typecheck` does not cover it.

## Tasks

- [x] 1. Create `.github/workflows/haunt.yml` with triggers, permissions and the `verify` job
  - [x] 1.1 Write the workflow header
    - Create `.github/workflows/haunt.yml` with `name: Haunt`
    - Add `on.push` (branches `[main]`) and `on.pull_request` (branches `[main]`, types `[opened, synchronize, reopened]`), each with `paths-ignore: ["docs/**", "**.md"]`
    - Add workflow-level `permissions: { contents: read }` and nothing else
    - Add `concurrency` with group `haunt-${{ github.ref }}` and `cancel-in-progress: true`
    - Add workflow-level `env: { GHOST_LLM_MODEL: gemma3:1b }` as the one place the model name is defined
    - Do not reference the `secrets` context anywhere and do not set `GHOST_LLM_API_KEY`
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 2.1, 2.2, 2.3, 4.4_

  - [x] 1.2 Add the `verify` job
    - Add job `verify` with `runs-on: ubuntu-latest` and `timeout-minutes: 30`
    - Steps in order: `actions/checkout@v4`, `pnpm/action-setup@v4` with version `10.34.5`, `actions/setup-node@v4` with Node `24` and `cache: pnpm`
    - Then separate `run` steps, in this order: `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm build`, `pnpm test`, `pnpm eval:score`
    - Run `pnpm test` with no path filter so the matrix drift check in `apps/haunted-bank/src/matrix.test.ts` runs
    - Keep `pnpm eval:score` after `pnpm build`, because the scorer imports built `dist` output
    - Do not set `continue-on-error` on any step, so a failed step fails the job and skips the rest
    - Declare no job-level or step-level `GHOST_LLM_*` variable; the job inherits only the workflow-level `GHOST_LLM_MODEL`, which the offline tests and scorer do not use for any network call
    - _Requirements: 2.2, 2.3, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 13.1_

- [x] 2. Add `scripts/haunt-summary.mjs`, its tests and the root dependency
  - [x] 2.1 Declare the `@ghost-callers/report` dependency at the repo root
    - Add a `dependencies` block with `"@ghost-callers/report": "workspace:*"` to the root `package.json`; do not add a `package.json` under `scripts/`
    - Run `pnpm install` so `pnpm-lock.yaml` gets the matching `importers: .` `dependencies` entry, and keep both files in the same change
    - Confirm `pnpm install --frozen-lockfile` succeeds against the updated lockfile
    - _Requirements: 9.10, 9.11_

  - [x] 2.2 Implement `scripts/haunt-summary.mjs`
    - Follow the shape of `eval/score.mjs`: exported functions, `isMain(import.meta.url)` guard (import `isMain` from `../eval/util.mjs`), `process.exitCode = 0` set at the end
    - Export `parseArgs(argv)` (lenient: `--report`, `--mode`, `--exit-code`, unknown flags ignored, missing values left `undefined`), `normalizeMode` (`broken`/`fixed`, else `unknown`) and `normalizeExitCode` (digits only, else `unknown`)
    - Export `readRunReport(path)` returning `no_report` for a missing file, `unreadable` for invalid JSON or a value without a string `outcome`, an array `verdicts` and an object `trace`, otherwise `ok` with the report. It never throws
    - Export `renderSummaryMarkdown(read, mode, exitCode, formatReceipt = formatBugReceiptMarkdown)` with the header lines `Mode:`, `Outcome:`, `Exit code:`, one receipt per `haunting` verdict in order, `No proven hauntings.` when there are none, and `Bug receipt unavailable for haunting <n>` (1-based among haunting verdicts) when `formatReceipt` throws. The optional fourth parameter lets tests force a throw without patching imports. It reads only `outcome`, `verdicts` and `trace`
    - Export `writeStepSummary` (append to `GITHUB_STEP_SUMMARY` when set, else write to stdout) and `runHauntSummary(argv, env, deps)` with injectable stdout, stderr and formatter. It catches every failure, writes one generic stderr line with no report content on a write error, and always resolves with exit code 0
    - Import `formatBugReceiptMarkdown` from `@ghost-callers/report` so it resolves to `dist` under Node after `pnpm build` and to source under Vitest
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7, 9.8, 9.9, 9.10, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7_

  - [x] 2.3 Write the example-based tests in `scripts/haunt-summary.test.mjs`
    - Plain ESM `.mjs` like `eval/score.test.mjs`; import the script's exported functions directly; run offline with no network, no LLM and no prior build
    - Copy `eval/runs/broken-mama-ngozi-seed2.json` and `eval/runs/fixed-mama-ngozi-seed2.json` into a `mkdtemp` directory per test and point `GITHUB_STEP_SUMMARY` at a temp file
    - Broken fixture, mode `broken`, exit code `3`: assert the header lines `Mode: broken`, `Outcome: <outcome from the fixture>` and `Exit code: 3`, exactly one receipt per haunting verdict, and no occurrence of the fixture's `trace.goal.facts.pin` value
    - Fixed fixture: assert `No proven hauntings.` and no receipt
    - Assert the output and exit code 0 for a missing report file, a non-JSON file and a JSON file lacking the required fields
    - Assert output goes to stdout when `GITHUB_STEP_SUMMARY` is unset and is appended to the named file when set; assert argument parsing for a fully specified argv
    - Force one haunting's receipt formatting to throw through the injectable formatter and assert `Bug receipt unavailable for haunting <n>` appears while the other receipts remain
    - Point `GITHUB_STEP_SUMMARY` at a directory and assert a one-line stderr message with no report content and exit code 0
    - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.5, 9.7, 9.8, 10.1, 10.2, 10.5, 10.6, 10.7, 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 11.8, 11.9_

  - [x] 2.4 Write the shared fast-check generators in `scripts/testing/arbitraries.mjs`
    - Generators for a valid run report (`outcome` string, `verdicts` array, `trace` object with `goal.facts.pin`), haunting-shaped and whisper-shaped verdicts, malformed report content and malformed `--mode`/`--exit-code` values
    - Use only synthetic data; never print or assert anything shaped like a real phone number or API key
    - Keep the file out of the script's imports; only the property tests import it
    - _Requirements: 9.4, 9.5, 10.2, 10.3, 10.4_

  - [x] 2.5 Write property test for the header
    - Create `scripts/haunt-summary.properties.test.mjs`, at least 100 runs, tagged `Feature: ci-haunting, Property 1: Header reflects the run report and arguments`
    - **Property 1: Header reflects the run report and arguments**
    - **Validates: Requirements 9.4**

  - [x] 2.6 Write property test for receipt count and order
    - **Property 2: Receipt count and order match the haunting verdicts, including the empty case**
    - **Validates: Requirements 9.5, 9.8**

  - [x] 2.7 Write property test for PIN masking
    - **Property 3: The PIN never appears in the output**
    - **Validates: Requirements 9.7**

  - [x] 2.8 Write property test for excluded report fields
    - **Property 4: Only the allowed content appears**
    - **Validates: Requirements 9.9**

  - [x] 2.9 Write property test for malformed reports
    - **Property 5: Malformed report content is classified, never crashes the render**
    - **Validates: Requirements 10.2**

  - [x] 2.10 Write property test for argument fallbacks
    - **Property 6: Missing or invalid arguments fall back to "unknown"**
    - **Validates: Requirements 10.3, 10.4**

  - [x] 2.11 Write property test for receipt failure isolation
    - **Property 7: A failing receipt formatter is isolated to its own haunting**
    - Use the injectable formatter to throw for a generated subset of haunting verdicts
    - **Validates: Requirements 10.5**

  - [x] 2.12 Write property test for the never-throws guarantee
    - **Property 8: The script never throws and always exits 0**
    - Combine bad report content and bad arguments through the full `runHauntSummary`
    - **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7**

  - [x] 2.13 Checkpoint - Ensure the summary script tests pass
    - Run `pnpm vitest run scripts` and confirm the example tests (and any property tests written) pass
    - Ensure all tests pass, ask the user if questions arise.

- [x] 3. Add the `live-haunt` job to the workflow and verify the repo
  - [x] 3.1 Add the `live-haunt` job with Ollama and Haunted Bank preparation
    - Add job `live-haunt` to `.github/workflows/haunt.yml` with `needs: verify`, `runs-on: ubuntu-latest`, `timeout-minutes: 45` and job-level `env` of `GHOST_LLM_BASE_URL: http://127.0.0.1:11434/v1` and `GHOST_LLM_TIMEOUT_MS: "180000"`; `GHOST_LLM_MODEL` comes from the workflow-level variable and `GHOST_LLM_API_KEY` stays undefined
    - Repeat checkout, pnpm `10.34.5`, Node `24`, `pnpm install --frozen-lockfile` and `pnpm build`, because `dist/` is not shared between jobs
    - Add a step that installs Ollama, starts `ollama serve` in the background only when nothing answers on `127.0.0.1:11434`, writes its output to `$RUNNER_TEMP/ollama.log` and its PID to `$RUNNER_TEMP/ollama.pid`, polls `GET /api/tags` for HTTP 200 for up to 60 seconds, fails with a message naming the Ollama server on timeout, then runs `ollama pull "$GHOST_LLM_MODEL"`
    - Add a step that starts `pnpm --filter @ghost-callers/haunted-bank start` with `PORT=3919` and `NODE_ENV=test` in the background, writes to `$RUNNER_TEMP/bank.log` and `$RUNNER_TEMP/bank.pid`, polls `GET http://127.0.0.1:3919/__test/ledger?mode=broken` once per second for up to 30 seconds, and fails with a message naming the Haunted Bank on timeout
    - Address both services only as `127.0.0.1`; add no Attempt step before the pull and both probes have succeeded
    - _Requirements: 2.2, 2.3, 2.4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 4.11, 4.12, 13.2, 13.3, 13.4_

  - [x] 3.2 Add the Broken_Step
    - Add a step that, before every Attempt including each retry, sends `POST http://127.0.0.1:3919/__test/reset` and fails at once unless the status is 200 and the body is `{"reset":true}`. Place the reset inside the Attempt loop; the design's sketch resets once before the loop, which would leave retried Attempts with a dirty ledger
    - Run `node apps/cli/dist/bin.js haunt "http://127.0.0.1:3919/ussd?mode=broken" --caller mama-ngozi --seed 2 --ledger-url "http://127.0.0.1:3919/__test/ledger?mode=broken" --fail-on-haunting --out "$RUNNER_TEMP/report-broken-<attempt>.json"`, capturing the exit code with `|| code=$?` so a non-zero code does not end the shell
    - After every Attempt, run `node scripts/haunt-summary.mjs --report <path> --mode broken --exit-code "$code" || true` before acting on the code
    - Decide with a `case` on the code: `3` passes the step, `0` fails with "no proven haunting on the broken bank", `1` retries up to 3 Attempts then fails with "broken run stayed inconclusive after 3 attempts", anything else fails at once and prints the code
    - _Requirements: 5.1, 5.2, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 6.7, 8.1, 8.2, 8.3_

  - [x] 3.3 Add the Fixed_Step
    - Add a step that runs only after the Broken_Step has passed, with the same shape as task 3.2: reset before every Attempt inside the loop, the same CLI flags with `mode=fixed` in both URLs, report path `$RUNNER_TEMP/report-fixed-<attempt>.json`, and the summary script with `--mode fixed` after every Attempt
    - Decide with a `case`: `0` passes the step, `3` fails at once with "proven haunting on the fixed bank", `1` retries up to 3 Attempts then fails with "fixed run stayed inconclusive after 3 attempts", anything else fails at once and prints the code
    - _Requirements: 5.1, 5.2, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 8.1, 8.2, 8.3_

  - [x] 3.4 Add diagnostics and teardown steps
    - Add a final `if: failure()` step that prints the last 200 lines of `$RUNNER_TEMP/ollama.log` and `$RUNNER_TEMP/bank.log` under a heading naming each service, for each file that exists
    - Add a final `if: always()` step that kills the Ollama and Haunted Bank processes recorded in the PID files, only when the PID is still alive
    - _Requirements: 12.1, 12.2_

  - [x] 3.5 Final verification
    - Run `pnpm typecheck`, `pnpm build`, `pnpm test` and `pnpm eval:score` from the repo root, in that order, and confirm all pass; `pnpm test` includes `scripts/haunt-summary.test.mjs`
    - Search `.github/workflows/haunt.yml` to confirm it has no `secrets` reference and no `GHOST_LLM_API_KEY`, and that every service address uses `127.0.0.1`
    - Note for the user: the `live-haunt` job needs Ollama, a model pull and a runner, so it can only be exercised on GitHub, by opening a pull request
    - Note for the user: run `actionlint` on the workflow by hand before merging (for example `pipx run actionlint .github/workflows/haunt.yml`); it is a manual check, not a repo test
    - _Requirements: 2.2, 2.3, 2.4, 3.3, 3.5, 3.6, 11.1_

## Notes

- Tasks marked with `*` are optional and can be skipped for a faster MVP. The example-based tests in task 2.3 are required.
- Task 2.2 adds an optional injectable receipt formatter to `renderSummaryMarkdown` and `runHauntSummary` so tests can force a formatter failure (Requirement 11.9, Property 7) without patching imports. The design's sketched signature is otherwise unchanged.
- Task 3.2 and 3.3 reset the ledger inside the retry loop, as Requirement 5.1 requires.
- `GHOST_LLM_MODEL` is defined at workflow level (Requirement 4.4), so the `verify` job inherits it. Its steps use no network LLM call, and no `GHOST_LLM_BASE_URL` or key is set there (Requirement 3.7).
- The property tests live in `scripts/haunt-summary.properties.test.mjs` and share one file, so they run in sequential waves.
- Each task references specific requirements for traceability.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "2.1"] },
    { "id": 1, "tasks": ["1.2", "2.2"] },
    { "id": 2, "tasks": ["2.3", "2.4"] },
    { "id": 3, "tasks": ["2.5"] },
    { "id": 4, "tasks": ["2.6"] },
    { "id": 5, "tasks": ["2.7"] },
    { "id": 6, "tasks": ["2.8"] },
    { "id": 7, "tasks": ["2.9"] },
    { "id": 8, "tasks": ["2.10"] },
    { "id": 9, "tasks": ["2.11"] },
    { "id": 10, "tasks": ["2.12"] },
    { "id": 11, "tasks": ["2.13"] },
    { "id": 12, "tasks": ["3.1"] },
    { "id": 13, "tasks": ["3.2"] },
    { "id": 14, "tasks": ["3.3"] },
    { "id": 15, "tasks": ["3.4"] },
    { "id": 16, "tasks": ["3.5"] }
  ]
}
```
