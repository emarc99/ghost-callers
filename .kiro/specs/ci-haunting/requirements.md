# Requirements Document

## Introduction

This feature adds a GitHub Actions workflow, `.github/workflows/haunt.yml`, that runs Ghost Callers against its own demo bank on every change to `main` and on every pull request that touches code. The workflow has two jobs.

The `verify` job proves the repository is sound with no secrets: install, typecheck, build, the full test suite (which includes the property-test matrix drift check) and the offline re-scoring of the committed eval runs.

The `live-haunt` job proves the whole pipeline works end to end with a real, local language model. It installs Ollama on the runner, pulls `gemma3:1b`, starts the Haunted Bank, and runs the CLI as Mama Ngozi against the bank's broken mode (the CLI must exit 3, proven haunting) and its fixed mode (the CLI must exit 0, exorcised). Each run's report is rendered into the GitHub step summary by a small script, `scripts/haunt-summary.mjs`, which has its own test.

Design constraints this spec carries from the repository:

- The workflow needs no API key and no repository secret. The model runs on the runner.
- The seed fixes only the simulated phone's randomness. The language model is not deterministic, so `live-haunt` retries runs that reach no verdict (CLI exit code 1) and fails at once on any other unexpected exit code.
- The Haunted Bank has no host setting and binds its default interface. No app change is in scope. The workflow addresses the bank only as `127.0.0.1:3919`.
- Mama Ngozi's lens has no `double_charge` evidence kind. For her, `--ledger-url` only makes the CLI read the ledger before and after the visit and exit 1 if the ledger is unreachable. This spec keeps the flag as requested and does not claim it produces `double_charge` evidence.
- The `scripts/` folder is not a workspace package and the root `package.json` does not depend on `@ghost-callers/report`. The summary script therefore needs that dependency declared to resolve the receipt formatter.
- The spec is sized for three top-level tasks: (1) the summary script, its test and its dependency wiring, (2) the workflow file with its triggers, permissions and `verify` job, (3) the `live-haunt` job.

## Glossary

- **Haunt_Workflow**: The GitHub Actions workflow file `.github/workflows/haunt.yml`.
- **Verify_Job**: The job with id `verify` in the Haunt_Workflow.
- **Live_Haunt_Job**: The job with id `live-haunt` in the Haunt_Workflow.
- **Haunt_CLI**: The Ghost Callers command-line binary run as `node apps/cli/dist/bin.js haunt <url>`. Its exit codes are 0 (run finished, no failing haunting), 1 (run failure, no verdict reached), 2 (usage error) and 3 (proven haunting, only with `--fail-on-haunting`).
- **Haunted_Bank**: The demo USSD service in `apps/haunted-bank`, started with `pnpm --filter @ghost-callers/haunted-bank start`. Its `POST /ussd` route picks broken or fixed behaviour from the `mode` query parameter. Its `GET /__test/ledger` and `POST /__test/reset` routes exist only when `NODE_ENV` is not `production`.
- **Ollama_Server**: The local Ollama process that serves an OpenAI-compatible API at `http://127.0.0.1:11434/v1`.
- **Model_Variable**: The workflow-level environment variable `GHOST_LLM_MODEL`, whose value is `gemma3:1b`.
- **Attempt**: One invocation of the Haunt_CLI against one Haunted_Bank mode.
- **Broken_Step**: The part of the Live_Haunt_Job that runs Attempts against the `mode=broken` URLs.
- **Fixed_Step**: The part of the Live_Haunt_Job that runs Attempts against the `mode=fixed` URLs.
- **Run_Report**: The JSON file the Haunt_CLI writes when given `--out <file.json>`. It holds `outcome`, `verdicts`, `hauntings` and the raw `trace`.
- **Bug_Receipt**: The Markdown text that `formatBugReceiptMarkdown` from `@ghost-callers/report` returns for one haunting verdict and the Run_Report's `trace`. It masks the PIN.
- **Summary_Script**: The Node script `scripts/haunt-summary.mjs`.
- **Summary_Test**: The Vitest test file `scripts/haunt-summary.test.mjs`.
- **Step_Summary**: The Markdown file whose path GitHub Actions provides in the `GITHUB_STEP_SUMMARY` environment variable.
- **Root_Workspace**: The repository root `package.json` together with `pnpm-lock.yaml`.
- **Eval_Runs**: The committed run reports in `eval/runs/` (12 files: 6 broken, 6 fixed).

## Requirements

### Requirement 1: Triggers, path filtering and concurrency
**User Story:** As a maintainer, I want the haunt check to run on code changes to `main` and on pull requests, so that a regression is caught before merge without spending runner minutes on documentation-only edits.

#### Acceptance Criteria

1. WHEN a push to the `main` branch changes at least one file outside `docs/**` and `**.md`, THE Haunt_Workflow SHALL start a run.
2. WHEN a pull request targeting the `main` branch is opened, synchronized or reopened with at least one changed file outside `docs/**` and `**.md`, THE Haunt_Workflow SHALL start a run.
3. THE Haunt_Workflow SHALL declare `paths-ignore` with the values `docs/**` and `**.md` on both the `push` trigger and the `pull_request` trigger.
4. THE Haunt_Workflow SHALL declare the concurrency group `haunt-${{ github.ref }}` with `cancel-in-progress` set to `true`.

### Requirement 2: Permissions and no secrets
**User Story:** As a maintainer, I want the workflow to run with read-only access and no secrets, so that a pull request from a fork can run it and no credential can leak.

#### Acceptance Criteria

1. THE Haunt_Workflow SHALL declare workflow-level `permissions` with `contents: read` and no other permission.
2. THE Haunt_Workflow SHALL contain no reference to the `secrets` context.
3. THE Haunt_Workflow SHALL leave `GHOST_LLM_API_KEY` undefined in every job.
4. THE Live_Haunt_Job SHALL address the Ollama_Server and the Haunted_Bank only through the loopback address `127.0.0.1`.

### Requirement 3: Secret-free verify job
**User Story:** As a maintainer, I want a secret-free verification job, so that every pull request proves the typecheck, build, tests, property-test matrix and offline eval reproduction all pass.

#### Acceptance Criteria

1. THE Verify_Job SHALL run on `ubuntu-latest`.
2. WHEN the Verify_Job starts, THE Verify_Job SHALL check out the repository, provide pnpm 10.34.5 (the version pinned by the `packageManager` field of the root `package.json`) and provide Node.js 24 before running any pnpm command.
3. THE Verify_Job SHALL run `pnpm install --frozen-lockfile`, `pnpm typecheck`, `pnpm build`, `pnpm test` and `pnpm eval:score` as separate steps, in that order.
4. IF a step of the Verify_Job exits with a non-zero code, THEN THE Verify_Job SHALL fail and skip the remaining steps.
5. THE Verify_Job SHALL run `pnpm test` without a path filter, so that the matrix drift check in `apps/haunted-bank/src/matrix.test.ts` runs against `apps/haunted-bank/results/pbt-broken-mode.json`.
6. THE Verify_Job SHALL run `pnpm eval:score` only after `pnpm build` has completed, because the scorer imports the built output of `@ghost-callers/haunted-bank/engine`.
7. THE Verify_Job SHALL set no `GHOST_LLM_*` variable, so that `pnpm test` and `pnpm eval:score` run offline.

### Requirement 4: Live haunt preparation
**User Story:** As a maintainer, I want the live haunt to prepare a local model and a running bank, so that the CLI can run end to end on the runner with no external service.

#### Acceptance Criteria

1. THE Live_Haunt_Job SHALL start only after the Verify_Job has succeeded.
2. THE Live_Haunt_Job SHALL run on `ubuntu-latest`.
3. WHEN the Live_Haunt_Job starts, THE Live_Haunt_Job SHALL check out the repository, provide pnpm 10.34.5 and Node.js 24, run `pnpm install --frozen-lockfile` and run `pnpm build`, because build output is not shared between jobs.
4. THE Haunt_Workflow SHALL define the model name `gemma3:1b` once, as the Model_Variable at workflow level, and THE Live_Haunt_Job SHALL read the Model_Variable for both the model pull and the Haunt_CLI.
5. WHEN Ollama is installed and no server answers on `127.0.0.1:11434`, THE Live_Haunt_Job SHALL start `ollama serve` as a background process with its output redirected to a log file under `$RUNNER_TEMP`.
6. WHEN the Ollama_Server answers HTTP 200 to `GET http://127.0.0.1:11434/api/tags`, THE Live_Haunt_Job SHALL pull the model named by the Model_Variable with `ollama pull`.
7. IF the Ollama_Server does not answer HTTP 200 to `GET http://127.0.0.1:11434/api/tags` within 60 seconds, THEN THE Live_Haunt_Job SHALL fail with a message that names the Ollama_Server and SHALL start no Attempt.
8. THE Live_Haunt_Job SHALL start the Haunted_Bank with `pnpm --filter @ghost-callers/haunted-bank start`, with `PORT` set to `3919` and `NODE_ENV` set to a value other than `production`, as a background process with its output redirected to a log file under `$RUNNER_TEMP`.
9. WHEN the Haunted_Bank has been started, THE Live_Haunt_Job SHALL poll `GET http://127.0.0.1:3919/__test/ledger?mode=broken` once per second until the response status is 200.
10. IF the Haunted_Bank does not answer HTTP 200 to `GET http://127.0.0.1:3919/__test/ledger?mode=broken` within 30 seconds, THEN THE Live_Haunt_Job SHALL fail with a message that names the Haunted_Bank and SHALL start no Attempt.
11. THE Live_Haunt_Job SHALL start the first Attempt only after the model pull has completed and both readiness probes have succeeded.
12. THE Live_Haunt_Job SHALL set `GHOST_LLM_BASE_URL` to `http://127.0.0.1:11434/v1` and `GHOST_LLM_MODEL` to the Model_Variable value for every Attempt.

### Requirement 5: Ledger reset before every Attempt
**User Story:** As a maintainer, I want every Attempt to start from an empty test ledger, so that a retried or later Attempt is not affected by debits from an earlier one.

#### Acceptance Criteria

1. WHEN an Attempt is about to start, in either mode, THE Live_Haunt_Job SHALL send `POST http://127.0.0.1:3919/__test/reset` and require HTTP status 200 with the body `{"reset":true}`.
2. IF the reset request fails, returns a status other than 200 or returns a body other than `{"reset":true}`, THEN THE Live_Haunt_Job SHALL fail at once and SHALL NOT start that Attempt.

### Requirement 6: Broken-mode run expects a proven haunting
**User Story:** As a maintainer, I want the broken bank to be haunted in CI, so that a pipeline regression that stops the CLI from proving hauntings turns the check red.

#### Acceptance Criteria

1. WHEN the Broken_Step starts an Attempt, THE Live_Haunt_Job SHALL run `node apps/cli/dist/bin.js haunt "http://127.0.0.1:3919/ussd?mode=broken" --caller mama-ngozi --seed 2 --ledger-url "http://127.0.0.1:3919/__test/ledger?mode=broken" --fail-on-haunting --out <report path>`, where the report path is under `$RUNNER_TEMP` and names no file that existed before the Attempt.
2. THE Live_Haunt_Job SHALL capture the exit code of each Attempt without letting a non-zero exit code end the step shell before the exit code is evaluated.
3. WHEN a Broken_Step Attempt exits with code 3, THE Live_Haunt_Job SHALL treat the Broken_Step as passed.
4. IF a Broken_Step Attempt exits with code 0, THEN THE Live_Haunt_Job SHALL fail at once with a message that no proven haunting was reached on the broken bank.
5. IF a Broken_Step Attempt exits with code 1 and fewer than 3 Attempts have run in the Broken_Step, THEN THE Live_Haunt_Job SHALL start another Attempt.
6. IF the third Broken_Step Attempt exits with code 1, THEN THE Live_Haunt_Job SHALL fail with a message that the broken run stayed inconclusive after 3 Attempts.
7. IF a Broken_Step Attempt exits with code 2 or with any code other than 0, 1 and 3, THEN THE Live_Haunt_Job SHALL fail at once and print the exit code.

### Requirement 7: Fixed-mode run expects an exorcism
**User Story:** As a maintainer, I want the fixed bank to be exorcised in CI, so that a regression that makes the CLI report hauntings on a correct service turns the check red.

#### Acceptance Criteria

1. WHEN the Broken_Step has passed, THE Live_Haunt_Job SHALL start the Fixed_Step.
2. WHEN the Fixed_Step starts an Attempt, THE Live_Haunt_Job SHALL run `node apps/cli/dist/bin.js haunt "http://127.0.0.1:3919/ussd?mode=fixed" --caller mama-ngozi --seed 2 --ledger-url "http://127.0.0.1:3919/__test/ledger?mode=fixed" --fail-on-haunting --out <report path>`, where the report path is under `$RUNNER_TEMP` and names no file that existed before the Attempt.
3. WHEN a Fixed_Step Attempt exits with code 0, THE Live_Haunt_Job SHALL treat the Fixed_Step as passed.
4. IF a Fixed_Step Attempt exits with code 3, THEN THE Live_Haunt_Job SHALL fail at once with a message that a proven haunting was reached on the fixed bank.
5. IF a Fixed_Step Attempt exits with code 1 and fewer than 3 Attempts have run in the Fixed_Step, THEN THE Live_Haunt_Job SHALL start another Attempt.
6. IF the third Fixed_Step Attempt exits with code 1, THEN THE Live_Haunt_Job SHALL fail with a message that the fixed run stayed inconclusive after 3 Attempts.
7. IF a Fixed_Step Attempt exits with code 2 or with any code other than 0, 1 and 3, THEN THE Live_Haunt_Job SHALL fail at once and print the exit code.

### Requirement 8: Step summary wiring
**User Story:** As a reviewer, I want each run's result in the pull request's step summary, so that I can read the proven hauntings without opening raw logs.

#### Acceptance Criteria

1. WHEN an Attempt ends with any exit code, THE Live_Haunt_Job SHALL run the Summary_Script with the Attempt's report path, its mode (`broken` or `fixed`) and its exit code before the Live_Haunt_Job acts on that exit code.
2. WHEN the Summary_Script exits with a non-zero code, THE Live_Haunt_Job SHALL continue and SHALL decide pass, retry or fail from the Attempt exit codes alone.
3. THE Live_Haunt_Job SHALL run the Summary_Script for every Attempt, so that retried Attempts and their exit codes appear in the Step_Summary in the order they ran.

### Requirement 9: Summary script output
**User Story:** As a reviewer, I want a rendered haunting report with the PIN masked, so that I can paste a receipt into an issue without exposing a credential.

#### Acceptance Criteria

1. THE Summary_Script SHALL accept the arguments `--report <path>`, `--mode <broken|fixed>` and `--exit-code <integer>`.
2. WHEN the environment variable `GITHUB_STEP_SUMMARY` is set, THE Summary_Script SHALL append its Markdown output to the file at that path.
3. WHERE the environment variable `GITHUB_STEP_SUMMARY` is unset, THE Summary_Script SHALL write its Markdown output to standard output.
4. WHEN the Summary_Script reads a valid Run_Report, THE Summary_Script SHALL write a header that contains the lines `Mode: <mode>`, `Outcome: <outcome>` and `Exit code: <exit code>`, with the mode and exit code taken from the arguments and the outcome taken from the Run_Report `outcome` field.
5. WHEN a valid Run_Report holds N verdicts whose `verdict` field is `haunting`, THE Summary_Script SHALL write exactly N Bug_Receipts, one per haunting verdict, in the order of the Run_Report `verdicts` list.
6. THE Summary_Script SHALL obtain each Bug_Receipt by calling `formatBugReceiptMarkdown` from `@ghost-callers/report` with the haunting verdict and the Run_Report `trace`.
7. WHEN the Run_Report `trace` holds a non-empty PIN fact, THE Summary_Script SHALL write output that contains no occurrence of the PIN value.
8. WHEN a valid Run_Report holds no haunting verdict, THE Summary_Script SHALL write the header and the line `No proven hauntings.`.
9. THE Summary_Script SHALL write only the header, the Bug_Receipts and the status lines defined in this requirement and in Requirement 10, with no other Run_Report field.
10. THE Summary_Script SHALL resolve `@ghost-callers/report` when run by Node from the repository root after `pnpm build`, and when imported by Vitest with no build.
11. THE Root_Workspace SHALL declare `@ghost-callers/report` as a `workspace:*` dependency of the root `package.json` with the matching `pnpm-lock.yaml` update committed in the same change, so that `pnpm install --frozen-lockfile` succeeds.

### Requirement 10: Summary script resilience
**User Story:** As a maintainer, I want the summary step to never break the build, so that a missing or malformed report cannot hide the real exit-code verdict.

#### Acceptance Criteria

1. IF the file named by `--report` does not exist, THEN THE Summary_Script SHALL write the header with `Outcome: no report` and a line stating that the Haunt_CLI wrote no report, and SHALL write no Bug_Receipt.
2. IF the file named by `--report` is not valid JSON, or lacks an `outcome` string, a `verdicts` array or a `trace` object, THEN THE Summary_Script SHALL write the header with `Outcome: unreadable report` and a line stating that the report could not be read, and SHALL write no Bug_Receipt.
3. IF `--exit-code` is absent or is not an integer, THEN THE Summary_Script SHALL write `Exit code: unknown` in the header.
4. IF `--mode` is absent or is neither `broken` nor `fixed`, THEN THE Summary_Script SHALL write `Mode: unknown` in the header.
5. IF `formatBugReceiptMarkdown` throws for one haunting verdict, THEN THE Summary_Script SHALL write the line `Bug receipt unavailable for haunting <n>`, where `<n>` is the verdict's 1-based position among the haunting verdicts, and SHALL still write the Bug_Receipts of the remaining haunting verdicts.
6. IF writing to the Step_Summary fails, THEN THE Summary_Script SHALL write a one-line message to standard error that contains no Run_Report content.
7. WHEN any condition in this requirement occurs, THE Summary_Script SHALL exit with code 0.

### Requirement 11: Summary script test
**User Story:** As a maintainer, I want the summary script covered by an offline test, so that a change to the report format or the receipt formatter cannot silently break the CI summary or leak a PIN.

#### Acceptance Criteria

1. THE Summary_Test SHALL be discovered and run by `pnpm test`.
2. THE Summary_Test SHALL run offline and deterministically, with no network access, no LLM call and no prior `pnpm build`.
3. THE Summary_Test SHALL use the committed runs `eval/runs/broken-mama-ngozi-seed2.json` and `eval/runs/fixed-mama-ngozi-seed2.json` as Run_Report fixtures, and SHALL write its Step_Summary output to a temporary file.
4. THE Summary_Test SHALL assert that the output for the broken fixture contains the header lines `Mode: broken`, `Outcome: <outcome>` and `Exit code: 3`, with `<outcome>` read from the fixture, and exactly one Bug_Receipt for each haunting verdict in the fixture.
5. THE Summary_Test SHALL assert that the output for the broken fixture contains no occurrence of the fixture's PIN value (the `pin` fact in its `trace.goal.facts`).
6. THE Summary_Test SHALL assert that the output for the fixed fixture contains `No proven hauntings.` and no Bug_Receipt.
7. THE Summary_Test SHALL assert the outputs for a missing report file, a file with invalid JSON and a JSON file lacking the required fields, together with the exit code 0 for each.
8. THE Summary_Test SHALL assert that the output goes to standard output when `GITHUB_STEP_SUMMARY` is unset and is appended to the named file when it is set.
9. THE Summary_Test SHALL assert that one haunting verdict whose receipt formatting throws yields the `Bug receipt unavailable for haunting <n>` line and does not remove the Bug_Receipts of the other haunting verdicts.

### Requirement 12: Diagnostics and teardown
**User Story:** As a maintainer, I want logs and a clean teardown when the live haunt fails, so that I can diagnose a red check without re-running it.

#### Acceptance Criteria

1. IF any step of the Live_Haunt_Job fails, THEN THE Live_Haunt_Job SHALL print the last 200 lines of the Ollama_Server log and of the Haunted_Bank log to the job log, each under a heading that names the service, for every log file that exists.
2. WHEN the Live_Haunt_Job ends with any result, THE Live_Haunt_Job SHALL stop the Haunted_Bank and Ollama_Server processes that the job started.

### Requirement 13: Timeouts
**User Story:** As a maintainer, I want explicit time limits sized for CPU-only inference, so that a stuck run fails in bounded time and a slow but healthy run is not cut off.

#### Acceptance Criteria

1. THE Verify_Job SHALL declare `timeout-minutes: 30`.
2. THE Live_Haunt_Job SHALL declare `timeout-minutes: 45`.
3. THE Live_Haunt_Job SHALL set `GHOST_LLM_TIMEOUT_MS` to `180000` for every Attempt, because CPU-only inference of the local model takes one to two minutes per visit and the CLI default of 60000 ms is shorter.
4. IF the Live_Haunt_Job exceeds its `timeout-minutes`, THEN THE Haunt_Workflow SHALL report the Live_Haunt_Job as failed.
