# Requirements Document

## Introduction

This spec adds `@ghost-callers/mcp-server` (`apps/mcp-server`), Ghost Callers as a local MCP server over stdio. Kiro's agent registers it as `ghost_callers` and calls three tools while it builds a USSD service: `list_callers` to see the shipped callers, `haunt` to send one of them to a callback URL, and `get_report` to read the full Run_Report of the latest haunt. This is the build-and-haunt loop from `product.md`.

The `haunt` tool runs the same pipeline as the CLI (evidence-and-guard Requirement 15.1), using the existing APIs by name: `loadPersonas`, `personaPhoneConfig`, `runVisit`, `draftReport` and `llmConfigFromEnv` / `createOpenAiCompatibleClient` from `@ghost-callers/callers`; `validatePhoneConfig` and `createGatewayAdapter` from `@ghost-callers/phone`; `collectEvidence` from `@ghost-callers/evidence`; `applyGuard` from `@ghost-callers/guard`; and `buildReport` and `formatBugReceiptMarkdown` from `@ghost-callers/report`.

Decisions in this draft:

- **The MCP server composes the packages itself and doesn't import `apps/cli`.** `structure.md` allows one app-to-app import (`apps/web` → haunted-bank's engine). The server repeats the CLI's short composition (ledger read before and after, evidence, draft, guard, report) and adds no measurement or verdict logic of its own.
- **SDK:** `@modelcontextprotocol/sdk` `^1.32.2` (the current `latest` tag of the v1 line that the user named) and its required peer `zod` `^4.6.7`, both added to the `catalog:` block first.
- **Callback URLs:** any absolute `http:` or `https:` URL, as in the CLI. `security.md` allows arbitrary URLs in the MCP server because it runs on the user's own machine.
- **One haunt at a time.** A second `haunt` call while one runs gets a `haunt_busy` error, so the cached "latest report" is never ambiguous.
- **Persistence is opt-in.** `haunt` with `save: true` writes the report to `temp/runs/latest.json` under the server's working directory, and `temp/` is gitignored. `get_report` falls back to that file when the in-memory cache is empty, so a report survives a server restart. Reports are not written under `.kiro/`, which is always committed.
- **Inconclusive outcomes are results, not tool errors.** A visit that ends `decision_failed`, `llm_error` or `phone_rejected` still returns its summary with the `inconclusive` Ending and is cached.
- **The LLM config is read per `haunt` call**, so `list_callers` and `get_report` work with no LLM environment set.
- `haunt` is not auto-approved because each call sends USSD and LLM requests. `list_callers` and `get_report` only read local data.

Known limitations:

- A haunt makes one LLM call per keypress plus one for the report. On a slow model it can outlast the MCP client's tool-call timeout. Progress notifications are out of scope.
- `.kiro/settings/mcp.json` points at `dist/`, so `pnpm build` must run before Kiro starts the server.

Out of scope: progress notifications, MCP resources and prompts, HTTP transports, the Kiro power package, the CI workflow, hooks, property-based tests, and manifest and tsconfig meta-tests.

## Glossary

- **MCP_Server**: the workspace package `@ghost-callers/mcp-server` in `apps/mcp-server`, an MCP server built with `@modelcontextprotocol/sdk` that talks over stdio.
- **MCP_Client**: the program that starts the MCP_Server as a child process and calls its tools, for example Kiro's agent.
- **Tool_Result**: the MCP `CallToolResult` the MCP_Server returns for one tool call.
- **Tool_Error**: a Tool_Result with `isError` true and one text content item `{code}: {message}`, plus ` ({field})` when a field is named.
- **Entry_File**: `apps/mcp-server/src/index.ts`, built to `apps/mcp-server/dist/index.js`.
- **Tool_Handlers**: the functions that implement `list_callers`, `haunt` and `get_report`, each taking its validated input and a Server_Deps object.
- **Server_Deps**: the injected dependencies of the Tool_Handlers: the Env_Object, `fetch`, a clock, the Persona_Loader, a file writer, a file reader and the Report_Store.
- **Env_Object**: the record of environment variable names to values that the MCP_Server reads: the process environment plus the variables of a `.env` file in the working directory for every name the process environment doesn't set.
- **Report_Store**: the in-memory holder of the Latest_Report, one per MCP_Server process.
- **Latest_Report**: the Run_Report of the most recent `haunt` call that built one.
- **Runs_File**: `temp/runs/latest.json`, resolved against the MCP_Server's working directory.
- **Persona**, **Persona_Loader**, **Phone_Config_Builder**, **Visit_Runner**, **Report_Drafter**, **Llm_Config_Reader**: the Callers_Package's `Persona`, `loadPersonas`, `personaPhoneConfig`, `runVisit`, `draftReport` and `llmConfigFromEnv`.
- **Gateway_Adapter**: the Phone_Package's `createGatewayAdapter` in `@ghost-callers/phone/gateway`.
- **Evidence_Collector**, **Guard**, **Report_Builder**, **Bug_Receipt**: `collectEvidence`, `applyGuard`, `buildReport` and `formatBugReceiptMarkdown` from the evidence, guard and report packages.
- **Protocol_Package**, **Phone_Package**, **Callers_Package**: the existing packages `@ghost-callers/protocol`, `@ghost-callers/phone` and `@ghost-callers/callers`.
- **Run_Report**, **Run_Target**, **Ending**, **Epitaph**, **Haunting**, **Whisper**, **Verdict**, **Complaint**, **Evidence_Item**, **Draft_Report**, **Ledger_Debit**, **Ledger_Snapshot**, **Visit_Outcome**, **Inconclusive_Outcome**, **Claimed_Kind**: as defined in the evidence-and-guard spec.
- **Callback_URL**: the `url` input of `haunt`, the USSD service to haunt.
- **Ledger_URL**: the optional `ledgerUrl` input of `haunt`, for example the Haunted_Bank's `/__test/ledger?mode=broken`.
- **Haunted_Bank**: the existing app `@ghost-callers/haunted-bank`, the `*919#` demo service.
- **Caller_Summary**: the `list_callers` entry for one Persona (Requirement 3.2).
- **Haunt_Summary**: the JSON object a successful `haunt` returns (Requirement 6.1).
- **Synthetic_Range**: the phone numbers `+2348000000001` to `+2348000000099` in E.164 form.
- **Settings_File**: `.kiro/settings/mcp.json`.
- **MCP_Test_Suite**: the Vitest tests of the MCP_Server.

## Requirements

### Requirement 1: Package and dependencies

**User Story:** As a Ghost Callers developer, I want the MCP server as a workspace app that follows the repo's conventions, so that it builds and tests like every other package.

#### Acceptance Criteria

1. THE `catalog:` block of `pnpm-workspace.yaml` SHALL list `@modelcontextprotocol/sdk` `^1.32.2` and `zod` `^4.6.7`, and THE MCP_Server SHALL reference both as `"catalog:"`.
2. THE MCP_Server SHALL be the workspace package `@ghost-callers/mcp-server` in `apps/mcp-server`, depending with `workspace:*` on the Protocol_Package, the Phone_Package, the Callers_Package and the evidence, guard and report packages, and listing the Haunted_Bank only as a devDependency.
3. THE MCP_Server SHALL import nothing from `apps/cli` or any other app at runtime.
4. THE MCP_Server SHALL follow the two-tsconfig layout and the `typecheck` and `build` scripts set out in `tech.md`.
5. THE Entry_File SHALL be the only file that reads process values (`process.env`, `process.cwd()`, the `.env` file, stdin and stdout) and passes them to the Tool_Handlers as Server_Deps.
6. WHEN Node runs `apps/mcp-server/dist/index.js` without a `--conditions` flag, THE MCP_Server SHALL start and serve MCP over stdio.

### Requirement 2: Stdio server with exactly three tools

**User Story:** As Kiro's agent, I want a stdio MCP server with three clearly named tools, so that I can discover and call them under Kiro's tool-name rules.

#### Acceptance Criteria

1. WHEN an MCP_Client sends `tools/list`, THE MCP_Server SHALL return exactly the tools `list_callers`, `haunt` and `get_report`, each with a non-empty description and an input schema.
2. THE MCP_Server SHALL give every tool a name that matches `^[a-zA-Z][a-zA-Z0-9_]*$` and stays under 64 characters when prefixed with the server name `ghost_callers` and one separator.
3. THE MCP_Server SHALL write only MCP JSON-RPC messages to stdout and SHALL write its diagnostic lines to stderr as fixed text.
4. IF a Tool_Handler throws, THEN THE MCP_Server SHALL return the Tool_Error `internal_error: The tool failed unexpectedly.` and keep serving later calls.

### Requirement 3: `list_callers`

**User Story:** As Kiro's agent, I want the shipped callers and their constraints, so that I can choose who to send to the menu I just wrote.

#### Acceptance Criteria

1. WHEN `list_callers` is called with an empty input, THE MCP_Server SHALL return one text content item holding a JSON array of one Caller_Summary per Persona from the Persona_Loader, in the Persona_Loader's order.
2. THE Caller_Summary SHALL hold the Persona's `id`, `name`, `role`, `phoneNumber`, `voice.languages`, `body.network` label, `lens.evidenceKinds`, `lens.menuDepthTolerance`, `behaviour.redialOn`, `behaviour.maxRedials`, `goal.id` and `goal.instruction`, and the `network`, `human` and `protocol` values of the Phone_Config that the Phone_Config_Builder builds for the Persona with seed 1 and service code `*919#`.
3. THE Caller_Summary SHALL leave out the Goal's `facts`, so that the synthetic PIN appears only in a Run_Report.
4. IF the Persona_Loader fails, THEN THE MCP_Server SHALL return the Tool_Error `personas_unavailable` with the loader's error code in the message.

### Requirement 4: `haunt` inputs

**User Story:** As Kiro's agent, I want to send one caller to a USSD callback URL with an optional ledger, seed and service code, so that I can reproduce a run and prove a double charge.

#### Acceptance Criteria

1. THE `haunt` tool SHALL accept the input fields `caller` (required string), `url` (required string), `ledgerUrl` (optional string), `seed` (optional integer, default 1), `serviceCode` (optional string, default `*919#`) and `save` (optional boolean, default false).
2. IF `seed` is not an integer from 0 to 4294967295, or `ledgerUrl` is given and is not an absolute `http:` or `https:` URL, THEN THE MCP_Server SHALL return the Tool_Error `invalid_input` naming the field.
3. IF the Llm_Config_Reader returns an error for the Env_Object, THEN THE MCP_Server SHALL return a Tool_Error with that error's code, message and field.
4. IF `caller` equals no Persona `id`, THEN THE MCP_Server SHALL return the Tool_Error `unknown_caller` whose message lists the available Persona ids.
5. IF the Phone_Config built for the Persona, `seed` and `serviceCode` fails the Phone_Package's `validatePhoneConfig`, THEN THE MCP_Server SHALL return a Tool_Error with the validation error's code, message and field.
6. IF the Gateway_Adapter rejects the Callback_URL, THEN THE MCP_Server SHALL return a Tool_Error with the adapter's error code and message.
7. THE MCP_Server SHALL run the checks of criteria 2 to 6 in that order and send no USSD, ledger or LLM request when any of them fails.
8. IF `haunt` is called while another `haunt` call is still running, THEN THE MCP_Server SHALL return the Tool_Error `haunt_busy` and leave the running call and the Report_Store unchanged.

### Requirement 5: `haunt` pipeline

**User Story:** As a QA developer, I want the MCP haunt to produce exactly what the CLI would for the same inputs, so that a haunting found by Kiro's agent is the same proven haunting CI reports.

#### Acceptance Criteria

1. WHEN the inputs pass Requirement 4, THE MCP_Server SHALL, in this order, read the ledger when a Ledger_URL is given, run the Visit_Runner with the Phone_Config from the Phone_Config_Builder, read the ledger again, run the Evidence_Collector, run the Report_Drafter with the Evidence_Items, run the Guard on the Draft_Report's `complaints` and run the Report_Builder.
2. THE MCP_Server SHALL create the Gateway_Adapter with a timeout of 30000 ms, so that a reply slower than the 10000 ms reply deadline is measured as `slow_reply` instead of failing as a gateway timeout.
3. WHERE a Ledger_URL is given, THE MCP_Server SHALL send a GET request to the Ledger_URL before and after the visit and pass the Evidence_Collector a Ledger_Snapshot holding only the debits of the second response whose `id` is absent from the first.
4. IF a ledger request fails, times out, answers with a status outside 200 to 299, or returns a body without a `debits` list of Ledger_Debits, THEN THE MCP_Server SHALL return the Tool_Error `ledger_unreadable`.
5. IF the Visit_Runner or the Report_Drafter returns an error, THEN THE MCP_Server SHALL return a Tool_Error with that error's code and leave the Report_Store unchanged.
6. THE MCP_Server SHALL set the Run_Target to the service code, the Callback_URL's origin and path without userinfo, query or fragment, and `mode` equal to the Callback_URL's `mode` query value when that value is `broken` or `fixed`, or null otherwise.
7. THE MCP_Server SHALL take every haunting, whisper, count and Ending from the Run_Report that the Report_Builder returns, and SHALL compute no verdict of its own.

### Requirement 6: `haunt` result

**User Story:** As Kiro's agent, I want a compact result with the hauntings, whispers, ending and paste-ready bug receipts, so that I can fix what was proven without reading the whole trace.

#### Acceptance Criteria

1. WHEN the Report_Builder returns a Run_Report, THE MCP_Server SHALL return one text content item holding a Haunt_Summary as JSON with two-space indentation.
2. THE Haunt_Summary SHALL hold `personaId`, `target`, `outcome`, `goalReached`, the counts `hauntings` and `whispers`, the `ending`, `ledgerMeasured`, `saved`, `hauntingDetails` and `whisperDetails`, all taken from the Run_Report and the call.
3. THE Haunt_Summary SHALL hold one `hauntingDetails` entry per Haunting, in Verdict order, with the Claimed_Kind, the Complaint `text`, each attached Evidence_Item's `id`, `kind` and `summary`, and `receipt` set to the Bug_Receipt for that Haunting and the Run_Report's trace.
4. THE Haunt_Summary SHALL hold one `whisperDetails` entry per Whisper, in Verdict order, with the Complaint's `kind`, `text` and the Whisper's reason.
5. THE Haunt_Summary SHALL set `ending` to the Run_Report's Ending, so that it carries the Epitaph for a tombstone, the `LINE EXORCISED · 0 HAUNTINGS` stamp and rest line for an exorcism, or the inconclusive line.
6. THE Haunt_Summary SHALL set `ledgerMeasured` to true when a Ledger_URL was read and to false otherwise.
7. WHEN the Visit_Outcome is an Inconclusive_Outcome and the Report_Drafter succeeds, THE MCP_Server SHALL return the Haunt_Summary as a Tool_Result with `isError` false.

### Requirement 7: Report cache and persistence

**User Story:** As Kiro's agent, I want the latest report kept after a haunt and optionally saved to disk, so that I can fetch the full receipts later, even after the server restarts.

#### Acceptance Criteria

1. WHEN the Report_Builder returns a Run_Report, THE MCP_Server SHALL replace the Latest_Report in the Report_Store with that Run_Report.
2. WHERE `save` is true, WHEN the Run_Report is built, THE MCP_Server SHALL write the Run_Report to the Runs_File as JSON with two-space indentation and a trailing newline, creating the `temp/runs/` folder when it is missing.
3. THE Haunt_Summary SHALL set `saved` to `not_requested` when `save` is false, `saved` when the Runs_File was written, and `failed` when the write failed.
4. IF the Runs_File write fails, THEN THE MCP_Server SHALL keep the Run_Report in the Report_Store and return the Haunt_Summary with `saved` set to `failed`.
5. THE `.gitignore` file SHALL list `temp/` above its last line `!.kiro/`, so that saved runs stay out of commits.

### Requirement 8: `get_report`

**User Story:** As Kiro's agent, I want the full Run_Report of the latest haunt, so that I can read the trace, evidence and verdicts behind a haunting.

#### Acceptance Criteria

1. WHEN `get_report` is called with an empty input and the Report_Store holds a Latest_Report, THE MCP_Server SHALL return one text content item holding the Latest_Report as JSON with two-space indentation.
2. WHEN `get_report` is called and the Report_Store is empty, THE MCP_Server SHALL read the Runs_File and return its Run_Report when the file parses as a JSON object whose `schemaVersion` is 1.
3. IF the Report_Store is empty and the Runs_File is missing, unreadable or not a JSON object with `schemaVersion` 1, THEN THE MCP_Server SHALL return the Tool_Error `no_report: No haunt has produced a report yet. Call haunt first.`
4. THE MCP_Server SHALL return from `get_report` a Run_Report deep-equal to the one the latest successful `haunt` call built in the same process.

### Requirement 9: Secrets and output hygiene

**User Story:** As a maintainer of a public repository, I want the MCP server to keep credentials and private URL parts out of every tool result and log line, so that an agent transcript leaks nothing.

#### Acceptance Criteria

1. THE MCP_Server SHALL read LLM credentials only from the Env_Object through the Llm_Config_Reader, and SHALL accept no credential as a tool input.
2. THE MCP_Server SHALL build every Tool_Result and stderr line from fixed text, error codes, field names, Persona data, Run_Report values and Bug_Receipts.
3. THE MCP_Server SHALL leave out of every Tool_Result and stderr line the API key, the LLM base URL, the LLM model name, every request header, the full Callback_URL and the Ledger_URL.
4. THE MCP_Server SHALL send USSD requests only to the Callback_URL, ledger requests only to the Ledger_URL and LLM requests only to the base URL in the Env_Object.
5. THE MCP_Test_Suite fixtures SHALL use only phone numbers from the Synthetic_Range and invented names such as `ADA OKAFOR`.

### Requirement 10: Kiro registration

**User Story:** As a Ghost Callers developer, I want the server registered in the project's MCP settings, so that Kiro's agent can haunt the bank while building it.

#### Acceptance Criteria

1. THE Settings_File SHALL register one server under the key `ghost_callers` in `mcpServers`, with `command` `node` and `args` `["apps/mcp-server/dist/index.js"]`.
2. THE Settings_File SHALL set `autoApprove` for `ghost_callers` to exactly `["list_callers", "get_report"]`, so that every `haunt` call needs the user's approval.
3. THE Settings_File SHALL hold no API key, LLM base URL or other secret, so that the MCP_Server reads them from the environment or the `.env` file.

### Requirement 11: Tests

**User Story:** As a Ghost Callers developer, I want offline tests for each tool handler, so that the build-and-haunt loop stays trustworthy without a network or a real model.

#### Acceptance Criteria

1. THE MCP_Test_Suite SHALL run offline and deterministically under `pnpm test`, with an injected `fetch` that routes USSD and ledger requests to the Haunted_Bank's app in process and LLM requests to a scripted stub, an injected clock, fixed seeds, an in-memory file writer and reader, and no real LLM, socket or `process.env`.
2. THE MCP_Test_Suite SHALL check that `list_callers` returns one Caller_Summary for each shipped Persona with the fields of Requirement 3.2 and no `facts`.
3. THE MCP_Test_Suite SHALL check that a broken-mode `haunt` with a Ledger_URL returns at least one `hauntingDetails` entry with a non-empty `receipt` and a `tombstone` Ending, and that a fixed-mode `haunt` returns 0 hauntings and an `exorcised` Ending.
4. THE MCP_Test_Suite SHALL check the `haunt` Tool_Errors `invalid_input`, `unknown_caller` (listing the Persona ids), a missing LLM variable, `ledger_unreadable` and `haunt_busy`, and that a failing check sends no request.
5. THE MCP_Test_Suite SHALL check that `get_report` returns `no_report` before any haunt, returns a Run_Report deep-equal to the cached one after a haunt, and falls back to the Runs_File when the Report_Store is empty.
6. THE MCP_Test_Suite SHALL check that `save: true` writes the Runs_File and that a failed write gives `saved` `failed` with the Run_Report still cached.
7. THE MCP_Test_Suite SHALL check that no Tool_Result text contains the stub API key, LLM base URL or model name, or the Callback_URL's query.
8. THE MCP_Test_Suite SHALL connect an SDK client to the MCP_Server over an in-memory transport and check that `tools/list` returns exactly `list_callers`, `haunt` and `get_report`.
9. THE MCP_Test_Suite SHALL leave property-based tests and manifest and tsconfig meta-tests out of scope.
