# Requirements Document

## Introduction

`@ghost-callers/callers` (folder `packages/callers`) plays the caller in Ghost Callers. It holds the persona schema and the three shipped persona files, an OpenAI-compatible LLM client behind a stubbable interface, a tolerant normalizer that turns a small model's messy reply into one keypress and one thought, the observe → decide → act loop `runVisit` on top of `@ghost-callers/phone`, and the post-visit `draftReport` that collects raw complaints together with the evidence ids the model cited.

The package plays a person and writes down what the person said. It never measures and never judges. Measurements come from the Phone_Package's Step_Records, evidence ids come from the Evidence_Package, and the haunting-or-whisper verdict comes from the Guard (`guard-principle.md`). These requirements are derived from the approved `design.md` in this folder. Protocol rules come from `ussd-protocol.md`; voice rules come from `persona-voice.md` and `nigerian-context.md`.

Settled decisions, confirmed with the user and recorded here so later tasks don't reopen them:

- **Input charset is `^[0-9#]+$`.** The Action_Normalizer rejects `*` with `input_contains_delimiter`, because the Phone_Package's `serializeText` joins inputs with `*` and an input containing `*` can't be sent. The charset also rejects words such as `Yes` where the screen asks for `1`.
- **No typo field.** Tolu (fast, mistypes) is a stretch goal. The Persona_Schema gains a typo field only when Tolu's file is written; until then an unknown top-level key is rejected like any other.
- **No JSON mode.** The Openai_Client sends no `response_format` field, because support differs across the Gemini, Groq, DeepSeek and Ollama OpenAI-compatible endpoints. The Action_Normalizer is the single answer to format drift.
- **Musa's Hausa redial line ships with a review note.** `musa.json` uses "Kai, network ya katse. Bari in sake gwadawa." from `nigerian-context.md`. A native Hausa speaker must review it before it appears in the demo or the video.
- **Redial is data, not an LLM call.** `behaviour.redialOn` and `behaviour.maxRedials` drive it, and the redial step's thought is the fixed `voice.onRedial` line, so drop-and-redial runs replay exactly.
- **An LLM failure mid-visit keeps the partial trace** (outcome `llm_error`), because its Step_Records are still real measurements.
- **One repair prompt by default** (`maxDecisionRetries` 1).
- **Lens evidence kinds are checked by shape only.** The kind list belongs to the Evidence_Package; a test checks the shipped files against the ten kinds in `product.md`.
- **The package never reads `process.env`.** `llmConfigFromEnv` takes the environment object as an argument.
- **Unknown top-level keys are reported after the ten ordered checks.** The design lists the unknown-key check after its validation order without placing it; this document places it last (Requirement 3.13).

Known limitation: planted bug 4 (`input_kills_session`, letters in the amount end the session) is out of reach for the shipped callers. Inputs are limited to `0`-`9` and `#`, so a caller could reach the bug only by typing `#` in the amount, and no shipped lens lists `input_kills_session`. Proving bug 4 needs a future caller or schema change.

Out of scope: evidence ids and kinds, the Guard, report rendering and epitaphs, the CLI, the MCP server, the eval harness, integration runs against `apps/haunted-bank` with Ollama, Tolu, and manifest, tsconfig and import-purity meta-tests.

## Glossary

- **Callers_Package**: the workspace package `@ghost-callers/callers` in `packages/callers`.
- **Runtime_File**: a file under `packages/callers/src/` that is neither a `*.test.ts` file nor under `src/testing/`.
- **Root_Entry**: the Runtime_File `packages/callers/src/index.ts`, served as `@ghost-callers/callers`.
- **Openai_Module**: the Runtime_File `packages/callers/src/openai.ts`, served as `@ghost-callers/callers/openai`.
- **Personas_Module**: the Runtime_File `packages/callers/src/personas.ts`, served as `@ghost-callers/callers/personas`.
- **Core_Module**: any Runtime_File other than the Openai_Module and the Personas_Module.
- **Callers_Test_Suite**: the Vitest and fast-check tests in `packages/callers/src/*.test.ts`, together with the stubs, fixtures and generators in `packages/callers/src/testing/`.
- **Phone_Package**: the workspace package `@ghost-callers/phone`. It provides `dial`, `sendInput`, `redial`, `validatePhoneConfig`, `resolveNetworkProfile`, `resolveHumanProfile`, `isSyntheticPhoneNumber`, the Built_In_Profiles and the types below.
- **Protocol_Package**: the workspace package `@ghost-callers/protocol`. It provides Result, Error_Value, `resolveConfig`, `isGsm7Text` and `serializeText`.
- **Evidence_Package**: the future workspace package in `packages/evidence` that turns a Visit_Trace into evidence items with ids `E1`, `E2`, ...
- **Guard**: the future workspace package in `packages/guard`, the only component that decides whether a complaint is a haunting or a whisper.
- **Result**: the Protocol_Package's union `{ ok: true, value }` or `{ ok: false, error }`.
- **Error_Value**: the Protocol_Package's plain-data error with a stable `code`, a fixed `message` and an optional `field`.
- **Phone_Config**: the Phone_Package's configuration of one simulated phone (seed, phone number, service code, network profile, human profile, protocol config).
- **Gateway**: the Phone_Package's interface through which a Ussd request reaches a USSD_Service.
- **Step_Record**: the Phone_Package's plain-data record of one phone step, including `stepIndex`, `input`, `screenText` and `status`.
- **Session_Status**: one of `open`, `ended`, `dropped`, `expired` or `failed`, as defined by the Phone_Package.
- **Human_Profile**: the Phone_Package's `readingWpm`, `keypressSeconds` and optional Large_Text_Mode.
- **Large_Text_Mode**: the Phone_Package's Human_Profile option with `charsPerLine`, `linesPerPage` and `scrollSeconds`.
- **Built_In_Profiles**: the Phone_Package's network profiles for the three Network_Labels. Their numbers are assumptions.
- **USSD_Service**: the HTTP handler behind a callback URL, for example the Haunted Bank `*919#`.
- **Synthetic_Range**: the phone numbers `+2348000000001` to `+2348000000099` in E.164 form.
- **Network_Label**: one of `2G-Weak`, `2G-Rural` and `3G-Urban`.
- **Evidence_Kind_List**: the ten kinds in `product.md`: `over_length`, `slow_reply`, `session_timeout`, `deep_menu`, `no_way_back`, `input_kills_session`, `unclear_confirmation`, `pin_exposed`, `double_charge`, `goal_not_completed`.
- **Persona_Schema**: the `Persona` type and its nested types in `packages/callers/src/schema.ts`.
- **Persona**: a value that the Persona_Validator accepted.
- **Persona_File**: a JSON file in `packages/callers/personas/` that holds one Persona.
- **Persona_Validator**: the function `validatePersona` in `schema.ts`.
- **Phone_Config_Builder**: the function `personaPhoneConfig` in `schema.ts`.
- **Persona_Loader**: the function `loadPersonas` in the Personas_Module.
- **Goal**: a Persona's `goal`: `id`, `instruction`, `facts` and `successText`.
- **Redial_Trigger**: one of the Session_Statuses `dropped`, `expired` and `failed`.
- **Hausa_Redial_Line**: the `voice.onRedial` value of `musa.json`.
- **Llm_Client**: the interface with one method, `complete`, through which the Callers_Package asks a language model for a reply.
- **Llm_Request**: the value passed to `complete`: `messages`, `temperature` and `maxTokens`.
- **Model_Reply**: the text an Llm_Client returns for one Llm_Request.
- **Stub_Llm**: the scripted Llm_Client in `src/testing/stub-llm.ts`.
- **Scripted_Gateway**: the function-backed Gateway in `src/testing/stub-gateway.ts`.
- **Openai_Client**: the Llm_Client returned by `createOpenAiCompatibleClient` in the Openai_Module.
- **Llm_Config**: `baseUrl`, `model`, an optional `apiKey` and `timeoutMs`.
- **Llm_Config_Reader**: the function `llmConfigFromEnv` in the Openai_Module.
- **Env_Object**: a plain record from environment variable names to string values, passed in by the CLI, MCP server or a test.
- **Action_Normalizer**: the function `normalizeAction` in `normalize.ts`.
- **Caller_Action**: either `{ kind: "input", input, thought }` or `{ kind: "hang_up", thought }`.
- **Normalize_Limits**: `maxInputLength` and `maxThoughtLength`, both positive integers.
- **Keypad_Input**: a string matching `^[0-9#]{1,maxInputLength}$`.
- **Thought**: null, or a non-empty string of at most `maxThoughtLength` code points with no leading or trailing whitespace and no run of more than one whitespace character.
- **Repair_Tag**: one value of the `Repair` type naming one fix the normalizers applied, for example `stripped_fence` or `alias_key`.
- **Input_Aliases**: the key names `input`, `key`, `keys`, `keypress`, `press`, `choice`, `option`, `selection`, `select`, `answer`, `digit`, `digits`, `number`, `reply`, `entry`, `value`.
- **Thought_Aliases**: the key names `thought`, `thoughts`, `think`, `thinking`, `reason`, `reasoning`, `rationale`, `comment`, `note`, `monologue`, `feeling`, `say`.
- **Nest_Keys**: the key names `action`, `response`, `result`, `output`, `decision`, `next`.
- **Prompt_Builder**: the functions `buildDecisionMessages`, `buildRepairMessage` and `buildReportMessages` in `prompts.ts`.
- **Visit_Runner**: the function `runVisit` in `visit.ts`.
- **Visit_Options**: the options of one visit: `maxSteps`, `maxDecisionRetries`, `historyTurns`, `temperature`, `maxTokens`, `maxInputLength`, `maxThoughtLength` and an optional `goal`.
- **Decision_Turn**: one Llm_Client call plus up to `maxDecisionRetries` repair calls, which together choose the next Caller_Action.
- **Decision_Failure**: the record of one rejected Model_Reply: `afterStepIndex`, the Error_Value and `rawExcerpt`.
- **Trace_Step**: one entry of a Visit_Trace: the caller's action (`dial`, `redial` or `input`), its Thought, its decision metadata (`llmCalls` and Repair_Tags, or null) and the Step_Record.
- **Visit_Trace**: the plain-data result of one visit, described in Requirement 17.
- **Visit_Outcome**: one of `goal_reached`, `hung_up`, `ended`, `dropped`, `expired`, `failed`, `budget_exhausted`, `decision_failed`, `llm_error` and `phone_rejected`.
- **Goal_Match**: a Step_Record whose status is `open` or `ended` and whose `screenText` contains the Goal's `successText`, ignoring case.
- **Report_Normalizer**: the function `normalizeReport` in `normalize-report.ts`.
- **Report_Aliases**: the key names the Report_Normalizer accepts. Complaints: `complaints`, `issues`, `problems`, `hauntings`, `findings`, `items`. Text: `text`, `complaint`, `description`, `message`, `issue`, `detail`, `details`. Kind: `kind`, `type`, `category`, `evidencekind`. Cites: `cites`, `cite`, `evidence`, `evidenceids`, `ids`, `citations`, `refs`, `references`. Summary: `summary`, `overall`, `verdict`.
- **Evidence_Id_Token**: a substring matching `\bE\s?-?\s?(\d{1,4})\b`, ignoring case, written in canonical form as `E` followed by its digits.
- **Raw_Complaint**: one complaint as the model wrote it: `id` (`C1`, `C2`, ...), `text`, `kind` and `cites`.
- **Normalized_Report**: the Report_Normalizer's result: `summary`, `complaints` and Repair_Tags.
- **Report_Drafter**: the function `draftReport` in `report.ts`.
- **Report_Options**: `temperature`, `maxTokens`, `maxComplaints`, `maxComplaintLength`, `maxTraceSteps` and `maxRawChars`.
- **Evidence_Item_Like**: the structural type `{ id, kind, summary }` defined in `report.ts`.
- **Draft_Report**: the Report_Drafter's result: `personaId`, `summary`, `complaints`, `repairs` and `raw`.
- **Persona_Voice_Steering**: the steering file `.kiro/steering/persona-voice.md`.

## Requirements

### Requirement 1: Package wiring and module boundaries

**User Story:** As a Ghost Callers developer, I want the callers package to depend only on the protocol and phone packages and to keep network and file-system code behind subpaths, so that visits replay offline and no import cycle with the evidence package is possible.

#### Acceptance Criteria

1. THE Callers_Package SHALL declare the name `@ghost-callers/callers`, `"type": "module"` and exactly two dependencies, `"@ghost-callers/protocol": "workspace:*"` and `"@ghost-callers/phone": "workspace:*"`.
2. THE Callers_Package SHALL expose the entries `.` (source `./src/index.ts`), `./openai` (source `./src/openai.ts`) and `./personas` (source `./src/personas.ts`), each listing the conditions `@ghost-callers/source`, `types` and `default` in that order, with `types` and `default` pointing at the matching `.d.ts` and `.js` files in `dist/`.
3. THE Root_Entry SHALL export the Persona_Schema types, the Persona_Validator, the Phone_Config_Builder, the Llm_Client types, the Action_Normalizer, the Report_Normalizer, the Prompt_Builder functions, the Visit_Runner and the Report_Drafter, and SHALL export nothing from `src/testing/`.
4. THE Core_Module files SHALL import only ECMAScript built-ins, the Protocol_Package and the root entry of the Phone_Package, and SHALL reference no `node:*` module, `fetch`, `process`, `Date.now`, `setTimeout` or `Math.random`.
5. THE Openai_Module SHALL be the only Runtime_File that uses `AbortController`, `setTimeout` or `clearTimeout`, and SHALL send requests only through the `fetch` function passed to it.
6. THE Personas_Module SHALL be the only Runtime_File that imports a `node:*` module.
7. THE Callers_Package SHALL import nothing from `@ghost-callers/evidence` or `@ghost-callers/guard` in any Runtime_File, and nothing from `src/testing/` in any Runtime_File.
8. THE Callers_Package SHALL add no external dependency, so the `catalog:` block of `pnpm-workspace.yaml` stays unchanged.
9. THE Callers_Package SHALL define a `typecheck` script that runs `tsc --noEmit` and a `build` script that runs `tsc -p tsconfig.build.json`.

### Requirement 2: Persona schema

**User Story:** As a persona author, I want one typed schema for caller data files, so that a new caller is a new data file and the engine has no per-persona code.

#### Acceptance Criteria

1. THE Persona_Schema SHALL define a Persona with exactly the top-level fields `schemaVersion`, `id`, `name`, `role`, `phoneNumber`, `voice`, `body`, `lens`, `behaviour` and `goal`.
2. THE Persona_Schema SHALL define `voice` as `languages`, `register`, `examples` and `onRedial`; `body` as `network`, an optional `networkOverrides`, `human` (a Human_Profile, including its optional Large_Text_Mode) and an optional `protocol` (the Protocol_Package's config overrides); `lens` as `evidenceKinds` and `menuDepthTolerance`; `behaviour` as `redialOn` and `maxRedials`; and `goal` as `id`, `instruction`, `facts` and `successText`.
3. THE Persona_Schema SHALL describe a caller's network as one Network_Label plus optional overrides of `latencyMs`, `jitterMs` and `dropProbability`, with the default numbers taken from the Built_In_Profiles.
4. THE Callers_Package SHALL read every difference between callers (network, reading and typing speed, large-text mode, redial triggers and limit, voice and goal) from Persona fields, with no branch on a Persona's `id`.

### Requirement 3: Persona validation

**User Story:** As a persona author, I want a persona file with a mistake rejected with the exact field named, so that a typo can't silently fall back to a default.

#### Acceptance Criteria

1. WHEN the Persona_Validator receives a value that passes every check in criteria 3 to 12 and has no top-level key outside the Persona_Schema, THE Persona_Validator SHALL return that value as a Persona.
2. IF a value fails one or more of the checks in criteria 3 to 12, THEN THE Persona_Validator SHALL return the error `invalid_persona` with `field` set to the dotted path of the first failing field (for example `body.human.readingWpm`), taking the checks in the order of criteria 3 to 12.
3. THE Persona_Validator SHALL require `schemaVersion` to equal 1.
4. THE Persona_Validator SHALL require `id` to match `^[a-z][a-z0-9-]{0,39}$`, `name` to be a non-empty string of at most 60 characters and `role` to be a non-empty string of at most 120 characters.
5. THE Persona_Validator SHALL require `phoneNumber` to be in the Synthetic_Range, as decided by the Phone_Package's `isSyntheticPhoneNumber`.
6. THE Persona_Validator SHALL require `voice.languages` to be a non-empty array of strings matching `^[a-z]{2,3}$`, `voice.register` to be a non-empty string, `voice.examples` to hold 1 to 5 non-empty strings of at most 160 characters each, and `voice.onRedial` to be a non-empty string of at most 160 characters.
7. THE Persona_Validator SHALL require `body.network` to be a Network_Label, every key of `body.networkOverrides` to be `latencyMs`, `jitterMs` or `dropProbability`, and the Built_In_Profile with those overrides applied to pass the Phone_Package's `resolveNetworkProfile`, reporting that function's `field` with the prefix `body.network.`.
8. THE Persona_Validator SHALL require `body.human` to pass the Phone_Package's `resolveHumanProfile`, reporting that function's `field` with the prefix `body.human.`.
9. WHERE `body.protocol` is present, THE Persona_Validator SHALL require `body.protocol` to pass the Protocol_Package's `resolveConfig`, reporting that function's `field` with the prefix `body.protocol.`.
10. THE Persona_Validator SHALL require `lens.evidenceKinds` to be a non-empty array of distinct strings matching `^[a-z]+(?:_[a-z]+)*$`, checked by shape only and without the Evidence_Package's kind list, and `lens.menuDepthTolerance` to be an integer from 1 to 20.
11. THE Persona_Validator SHALL require `behaviour.redialOn` to be an array of distinct Redial_Triggers and `behaviour.maxRedials` to be an integer from 0 to 5.
12. THE Persona_Validator SHALL require `goal.id` to match `^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$`, `goal.instruction` to be a non-empty string of at most 200 characters, `goal.facts` to be an object whose values are all strings of at most 40 characters, and `goal.successText` to be a non-empty string that passes the Protocol_Package's `isGsm7Text`.
13. IF a value passes the checks in criteria 3 to 12 but has a top-level key outside the Persona_Schema, THEN THE Persona_Validator SHALL return `invalid_persona` with `field` set to that key.
14. THE Persona_Validator SHALL build every `invalid_persona` message from fixed text that names the field or check and never contains the supplied value.

### Requirement 4: Phone configuration for a persona

**User Story:** As the CLI or the eval, I want a ready phone configuration for each persona, so that a visit uses the caller's own network and body.

#### Acceptance Criteria

1. WHEN the Phone_Config_Builder receives a Persona, a seed and a service code, THE Phone_Config_Builder SHALL return a Phone_Config holding that seed and service code, the Persona's `phoneNumber` and `body.human`, the Persona's `body.protocol` overrides when present, and the Built_In_Profile named by `body.network` with `body.networkOverrides` applied.
2. FOR ALL Personas, all seeds from 0 to 4294967295 and the service code `*919#`, THE Phone_Config_Builder SHALL return a Phone_Config that passes the Phone_Package's `validatePhoneConfig`.

### Requirement 5: Shipped persona files

**User Story:** As a demo viewer, I want three distinct callers with real constraints and respectful voices, so that the bank's bugs are shown through the people they would hurt.

#### Acceptance Criteria

1. THE Callers_Package SHALL ship exactly three Persona_Files in `packages/callers/personas/`: `mama-ngozi.json`, `musa.json` and `chidi.json`.
2. THE Persona_Files SHALL each pass the Persona_Validator, with an `id` equal to the file name without `.json`, and with an `id` and a `phoneNumber` that no other Persona_File uses.
3. THE Persona_Files SHALL set `phoneNumber` to `+2348000000001` for Mama Ngozi, `+2348000000002` for Musa and `+2348000000003` for Chidi.
4. THE Persona_Files SHALL set `name` and `role` to "Mama Ngozi" and "Trader who runs a stall in a busy market", to "Musa" and "Driver who works long routes between cities", and to "Chidi" and "Retired teacher who is partially sighted".
5. THE Persona_Files SHALL set `body.network` to `2G-Weak` for Mama Ngozi, `2G-Rural` for Musa and `3G-Urban` for Chidi.
6. THE Persona_Files SHALL set `body.human` to `readingWpm` 120 and `keypressSeconds` 1.2 for Mama Ngozi; to `readingWpm` 160 and `keypressSeconds` 0.9 for Musa; and to `readingWpm` 90, `keypressSeconds` 1.5 and a Large_Text_Mode with `charsPerLine` 12, `linesPerPage` 4 and `scrollSeconds` 2.5 for Chidi.
7. THE Persona_Files SHALL set `voice.languages` and `voice.register` to `["pcm", "en"]` and "Nigerian Pidgin, practical, brief" for Mama Ngozi, to `["ha", "en"]` and "Hausa-first; reads menu words in plain English" for Musa, and to `["en"]` and "Careful, formal English" for Chidi.
8. THE Persona_Files SHALL set `voice.onRedial` to "Network don cut. Make I try am again." for Mama Ngozi, "Kai, network ya katse. Bari in sake gwadawa." for Musa and "The call was cut off. I will dial again." for Chidi.
9. THE Persona_Files SHALL share the goal `id` `send-5000`, the `facts` `recipientAccount` "0000000001", `recipientName` "ADA OKAFOR", `amount` "5000" and `pin` "1234", and the `successText` "Sent NGN 5,000", which matches the Haunted Bank's success reply in both broken and fixed mode.
10. THE `mama-ngozi.json` Persona_File SHALL set `goal.instruction` to "Check your balance first to be sure you have enough, then send ₦5,000 to ADA OKAFOR, account 0000000001."
11. THE `musa.json` and `chidi.json` Persona_Files SHALL set `goal.instruction` to "Send ₦5,000 to ADA OKAFOR, account 0000000001."
12. THE `mama-ngozi.json` Persona_File SHALL set `lens.evidenceKinds` to `over_length`, `no_way_back`, `slow_reply`, `unclear_confirmation`, `pin_exposed`, `session_timeout`, `deep_menu` and `goal_not_completed`, and `lens.menuDepthTolerance` to 4, so that the lens covers planted bugs 1, 2, 3, 5, 6 and 7 on her balance-then-transfer path.
13. THE `musa.json` Persona_File SHALL set `lens.evidenceKinds` to `double_charge`, `deep_menu`, `no_way_back`, `slow_reply`, `unclear_confirmation`, `pin_exposed`, `session_timeout` and `goal_not_completed`, and `lens.menuDepthTolerance` to 5, so that the lens covers planted bugs 2, 3, 5, 6, 7 and 8 on his transfer-and-redial path.
14. THE `chidi.json` Persona_File SHALL set `lens.evidenceKinds` to `over_length`, `unclear_confirmation`, `pin_exposed` and `goal_not_completed`, and `lens.menuDepthTolerance` to 5.
15. THE Persona_Files SHALL set `behaviour` to `redialOn` `["dropped"]` and `maxRedials` 2 for Musa, and to `redialOn` `[]` and `maxRedials` 0 for Mama Ngozi and Chidi.
16. THE Persona_Files SHALL take every `lens.evidenceKinds` entry from the Evidence_Kind_List other than `input_kills_session`.
17. THE Persona_Files SHALL write `voice.register`, `voice.examples` and `voice.onRedial` as a capable adult speaking in the persona's own language mix, following `persona-voice.md` and `nigerian-context.md`, with no stereotype, caricatured English or mockery.
18. WHERE the Hausa_Redial_Line appears in the demo or the video, THE Hausa_Redial_Line SHALL first have passed a review by a native Hausa speaker.

### Requirement 6: Persona loader

**User Story:** As the CLI, the MCP server or the eval, I want to load all shipped personas with one call, so that every surface uses the same validated callers.

#### Acceptance Criteria

1. WHEN the Persona_Loader is called without a directory, THE Persona_Loader SHALL read the directory `new URL("../personas/", import.meta.url)`, which resolves to `packages/callers/personas/` from both `src/` and `dist/`.
2. WHEN the Persona_Loader reads a directory, THE Persona_Loader SHALL read every `*.json` file in it sorted by file name, parse each file, validate it with the Persona_Validator and return the Personas in that order.
3. IF a Persona_File can't be read, THEN THE Persona_Loader SHALL return `persona_unreadable` with `file` set to the file name.
4. IF a Persona_File is not valid JSON, THEN THE Persona_Loader SHALL return `persona_bad_json` with `file` set to the file name.
5. IF a Persona_File fails the Persona_Validator, THEN THE Persona_Loader SHALL return the validator's `invalid_persona` Error_Value unchanged with `file` set to the file name.
6. IF a Persona's `id` differs from its file name without `.json`, THEN THE Persona_Loader SHALL return `persona_id_mismatch` with `file` set to the file name.
7. IF more than one file fails, THEN THE Persona_Loader SHALL report the first failing file in file-name order.

### Requirement 7: LLM client interface and offline test doubles

**User Story:** As a developer, I want every model call to go through one small interface, so that tests run offline with a stub and the CLI can plug in any OpenAI-compatible endpoint.

#### Acceptance Criteria

1. THE Callers_Package SHALL define the Llm_Client interface with one method, `complete`, that takes an Llm_Request and returns a Promise of a Result holding `{ text }` or an Error_Value whose code is `llm_unreachable`, `llm_timeout`, `llm_http_error` or `llm_bad_response`.
2. THE Callers_Package SHALL reach a language model only through an Llm_Client passed to the Visit_Runner or the Report_Drafter.
3. THE Callers_Test_Suite SHALL provide a Stub_Llm that returns scripted Model_Replies or scripted Error_Values in order and records every Llm_Request it receives.
4. THE Callers_Test_Suite SHALL provide a Scripted_Gateway that answers each request from a function of the request's `text`.
5. THE Callers_Test_Suite SHALL run offline and deterministically with the Stub_Llm, the Scripted_Gateway, injected `fetch` stubs and fixed fast-check seeds, and SHALL touch no real LLM, socket or `process.env`.

### Requirement 8: OpenAI-compatible client and environment config

**User Story:** As a developer running real visits, I want an environment-configured client for any OpenAI-compatible endpoint, so that Gemini, Groq, DeepSeek or a local Ollama model can play the caller without code changes.

#### Acceptance Criteria

1. THE Openai_Module SHALL define the variable names `GHOST_LLM_BASE_URL`, `GHOST_LLM_MODEL`, `GHOST_LLM_API_KEY` and `GHOST_LLM_TIMEOUT_MS` in one constant, `LLM_ENV`.
2. WHEN the Llm_Config_Reader receives an Env_Object, THE Llm_Config_Reader SHALL return an Llm_Config with `baseUrl` and `model` from their variables, `apiKey` from `GHOST_LLM_API_KEY` when that value is non-empty, and `timeoutMs` from `GHOST_LLM_TIMEOUT_MS`, or 60000 when that variable is unset or empty.
3. IF `GHOST_LLM_BASE_URL` or `GHOST_LLM_MODEL` is unset or empty, THEN THE Llm_Config_Reader SHALL return `missing_llm_env` with `field` set to the variable name.
4. IF `GHOST_LLM_BASE_URL` is not an absolute `http:` or `https:` URL, or `GHOST_LLM_TIMEOUT_MS` is set to something other than a positive integer, THEN THE Llm_Config_Reader SHALL return `invalid_llm_env` with `field` set to the variable name.
5. THE Llm_Config_Reader SHALL read configuration only from the Env_Object passed as its argument.
6. WHEN the Openai_Client completes an Llm_Request, THE Openai_Client SHALL POST through the injected `fetch` to the `baseUrl` with any trailing slash removed followed by `/chat/completions`, with the header `Content-Type: application/json` and a JSON body holding exactly `model`, `messages`, `temperature`, `max_tokens` and `stream: false`.
7. WHERE the Llm_Config holds a non-empty `apiKey`, THE Openai_Client SHALL send the header `Authorization: Bearer <apiKey>`.
8. WHERE the Llm_Config holds no `apiKey` or an empty one, THE Openai_Client SHALL send the request without an `Authorization` header.
9. WHEN the endpoint answers with a status from 200 to 299 and a body whose `choices[0].message.content` is a string, THE Openai_Client SHALL return that string as the reply `text`.
10. IF the injected `fetch` rejects before `timeoutMs` has passed, THEN THE Openai_Client SHALL return `llm_unreachable`.
11. IF the endpoint has not answered when `timeoutMs` has passed, THEN THE Openai_Client SHALL abort the request and return `llm_timeout`.
12. IF the endpoint answers with a status outside 200 to 299, THEN THE Openai_Client SHALL return `llm_http_error`.
13. IF the response body can't be parsed as JSON or holds no string at `choices[0].message.content`, THEN THE Openai_Client SHALL return `llm_bad_response`.
14. THE Openai_Client SHALL resolve every `complete` call with a Result instead of rejecting, and SHALL clear its timeout timer when the call ends.

### Requirement 9: Action normalizer reads drifted replies

**User Story:** As a developer running small local models, I want the caller's messy replies turned into one clean action, so that format drift doesn't end a visit that the model meant to continue.

#### Acceptance Criteria

1. WHEN the Action_Normalizer receives a Model_Reply, THE Action_Normalizer SHALL first remove every `<think>...</think>` block, an unclosed trailing `<think>` block and every code-fence marker (keeping the fenced contents), adding the Repair_Tag `stripped_think` or `stripped_fence` for each kind of removal made.
2. WHEN the cleaned reply holds balanced top-level `{...}` or `[...]` substrings, counting only brackets outside `"`-strings, THE Action_Normalizer SHALL try each substring in order of appearance and use the first one that yields a Caller_Action.
3. WHEN the first such substring is not the whole trimmed reply, THE Action_Normalizer SHALL add the Repair_Tag `extracted_from_prose`.
4. IF a candidate substring is not valid JSON, THEN THE Action_Normalizer SHALL retry it with cumulative repairs in this order: remove trailing commas (`trailing_comma`), turn single quotes into double quotes only when the candidate holds no `"` (`single_quotes`), quote bare keys (`unquoted_keys`), and replace `True`, `False` and `None` with JSON literals (`python_literals`), adding the Repair_Tag of each repair that was needed.
5. WHEN the Action_Normalizer looks up a key, THE Action_Normalizer SHALL match the Input_Aliases and the Thought_Aliases ignoring case and non-alphanumeric characters, use the first alias present in list order, and add `alias_key` when the key used is not `input` or `thought`.
6. WHEN a parsed object holds no Input_Aliases key but holds an object under one of the Nest_Keys, THE Action_Normalizer SHALL read the action from that nested object, one level deep, and add `nested_object`.
7. IF no candidate substring yields a Caller_Action, THEN THE Action_Normalizer SHALL search the reply for an alias field written as `<alias>: value` or `<alias> = value` in any quote style, and SHALL use a valid input found there, with any Thought_Aliases field found the same way, adding `regex_fallback`.
8. IF neither a candidate substring nor an alias field yields a Caller_Action, THEN THE Action_Normalizer SHALL take the keys from a phrase of "press", "presses" or "pressing" followed by keys, adding `regex_fallback`, or from a reply that is a single bare key token, adding `bare_input`.
9. WHEN the Action_Normalizer returns a Caller_Action, THE Action_Normalizer SHALL return with it the Repair_Tags it applied, in the order applied.
10. THE Prompt_Builder SHALL write each earlier input step in the decision history as the clean JSON object `{"thought": <thought>, "input": <input>}` instead of the model's raw reply.
11. FOR ALL Caller_Actions of kind `input` with a Keypad_Input and a Thought, normalizing the Prompt_Builder's clean JSON form of the action SHALL return an equal Caller_Action (round-trip property).
12. FOR ALL Caller_Actions of kind `input` with a Keypad_Input and a Thought that may contain `₦` or be null, and all drift decorations from the fixed set (code fence, `<think>` prefix, prose before and after, trailing comma, single quotes when the Thought has no quote characters, alias key names, one level of nesting under `action`, and a numeric input when the input is a plain integer without a leading zero), normalizing the decorated reply SHALL return the original Caller_Action (drift property).

### Requirement 10: Action normalizer produces keypad input only

**User Story:** As the phone simulator, I want every input the caller sends to be keypad digits or `#`, so that no input breaks the `*`-joined `text` field or the GSM-7 wire format.

#### Acceptance Criteria

1. WHEN the input value is an array, THE Action_Normalizer SHALL use the array's first element and add `array_input`.
2. WHEN the input value is a non-negative safe integer, THE Action_Normalizer SHALL use the integer's decimal string and add `numeric_input`.
3. WHEN the input value is a string that equals `hangup`, `giveup`, `quit`, `stop` or `endcall` after trimming, removing wrapping quotes or backticks, and ignoring case and non-alphanumeric characters, THE Action_Normalizer SHALL return a Caller_Action of kind `hang_up`.
4. WHEN the input value is any other string, THE Action_Normalizer SHALL trim it, remove wrapping quotes or backticks, whitespace, commas and a leading `NGN` (in any case) or `₦`, and add `cleaned_input` when anything was removed.
5. IF the input value is neither a string, an array nor a non-negative safe integer, THEN THE Action_Normalizer SHALL return `input_not_keypad`.
6. IF the cleaned input is empty, THEN THE Action_Normalizer SHALL return `no_action`.
7. IF the cleaned input contains `*`, THEN THE Action_Normalizer SHALL return `input_contains_delimiter`.
8. IF the cleaned input contains any character other than `0` to `9`, `*` and `#`, THEN THE Action_Normalizer SHALL return `input_not_keypad`.
9. IF the cleaned input is longer than `maxInputLength`, THEN THE Action_Normalizer SHALL return `input_too_long`.
10. THE Action_Normalizer SHALL check a cleaned input in the order of criteria 6 to 9 and report the first check that fails.
11. WHEN a Model_Reply writes an input as a bare number with leading zeros (for example `'key': 0000000001`), THE Action_Normalizer SHALL recover the digits as written, leading zeros included.
12. FOR ALL strings and all valid Normalize_Limits, every Caller_Action of kind `input` that the Action_Normalizer returns SHALL hold a Keypad_Input, which contains no `*`, passes the Protocol_Package's `serializeText` and is GSM-7 text (keypad-safety property).

### Requirement 11: Action normalizer extracts thoughts

**User Story:** As a demo viewer, I want a short thought in the caller's voice beside every keypress, so that I can follow what the caller understood.

#### Acceptance Criteria

1. WHEN the thought value is a string, THE Action_Normalizer SHALL trim it, collapse each run of whitespace into one space and cut it to `maxThoughtLength` code points, adding `truncated_thought` when it cut.
2. IF the thought value is missing, is not a string or is empty after trimming, THEN THE Action_Normalizer SHALL set the Thought to null and add `missing_thought`.
3. WHEN the Caller_Action comes from a "press" phrase or a bare key token, THE Action_Normalizer SHALL set the Thought to null and add `missing_thought`.
4. THE Action_Normalizer SHALL keep non-GSM-7 characters such as `₦` in a Thought, because a Thought is caller-side text that is never sent to the USSD_Service.

### Requirement 12: Action normalizer failures and totality

**User Story:** As the visit loop, I want every reply turned into either an action or a clearly named failure, so that I can send one repair prompt and record what went wrong.

#### Acceptance Criteria

1. IF the Model_Reply is empty or whitespace after noise removal, THEN THE Action_Normalizer SHALL return `empty_response`.
2. IF no step of Requirement 9 yields a Caller_Action, THEN THE Action_Normalizer SHALL return the first input error found in the order JSON candidates, then alias field search, then "press" phrase or bare token, or `no_action` when no input value was found.
3. FOR ALL strings, including the empty string, whitespace-only strings, strings with lone surrogates and strings of up to 10,000 characters, and all valid Normalize_Limits, THE Action_Normalizer SHALL return a Result without throwing (totality property).
4. THE Action_Normalizer SHALL return deep-equal Results for the same Model_Reply and Normalize_Limits.

### Requirement 13: Decision prompts

**User Story:** As a persona author, I want the decision prompt built only from persona data, so that each caller sounds like themselves without code of their own.

#### Acceptance Criteria

1. WHEN the Prompt_Builder builds decision messages, THE Prompt_Builder SHALL build the system message only from the Persona's `name`, `role`, `voice.register`, `voice.languages` and `voice.examples`, the Goal's `instruction` and `facts`, and fixed rules text.
2. THE Prompt_Builder SHALL write a decision system message that tells the caller to read the screen, press only digits or `#`, write one short first-person thought in their own voice as a capable adult who may say what confuses them, use `hang_up` as the input to stop, and answer with one JSON object of the form `{"thought": "<one short sentence>", "input": "<keys>"}`.
3. WHEN the Prompt_Builder builds a turn, THE Prompt_Builder SHALL send the latest screen as the user message `Screen:\n{screenText}`, preceded by the line `The network dropped. You dialled again.` when the latest Trace_Step is a redial.
4. THE Prompt_Builder SHALL replay at most the last `historyTurns` input steps, each as a user message with the screen shown before that step followed by an assistant message with the clean JSON of Requirement 9.10.
5. WHEN the Action_Normalizer rejects a Model_Reply and a retry remains, THE Visit_Runner SHALL ask again with the same messages plus an assistant message holding the first 500 code points of the rejected reply and one user message from `buildRepairMessage` that names the failure.
6. WHERE the Visit_Options hold a `goal`, THE Visit_Runner SHALL use that Goal instead of the Persona's `goal` in prompts, in goal detection and in the Visit_Trace.

### Requirement 14: Visit options and dial

**User Story:** As the CLI or the eval, I want visit limits to be validated configuration with sensible defaults, so that a bad option fails before any request is sent.

#### Acceptance Criteria

1. THE Visit_Runner SHALL default the Visit_Options to `maxSteps` 20, `maxDecisionRetries` 1, `historyTurns` 6, `temperature` 0.2, `maxTokens` 200, `maxInputLength` 20 and `maxThoughtLength` 200, defined in one place (`DEFAULT_VISIT_OPTIONS`).
2. IF a Visit_Options value is outside its range (`maxSteps` an integer from 1 to 60, `maxDecisionRetries` an integer from 0 to 3, `historyTurns` an integer from 0 to 20, `temperature` from 0 to 2, `maxTokens` an integer from 16 to 2048, `maxInputLength` an integer from 1 to 64, `maxThoughtLength` an integer from 20 to 500), THEN THE Visit_Runner SHALL return `invalid_visit_options` with `field` set to that option's name and send no request.
3. WHEN the Visit_Runner starts with valid Visit_Options, THE Visit_Runner SHALL dial once with the given Phone_Config and Gateway and record the dial as the first Trace_Step, with action `dial`, Thought null and decision metadata null.
4. IF the dial returns an Error_Value, THEN THE Visit_Runner SHALL return that Error_Value unchanged.
5. WHEN the dial succeeds, THE Visit_Runner SHALL return a Visit_Trace in an `ok` Result whatever the Visit_Outcome.

### Requirement 15: Observe, decide, act loop

**User Story:** As a QA developer, I want the caller to read each screen, choose a key and press it until the goal is reached or something stops them, so that the visit shows where a real person would get stuck.

#### Acceptance Criteria

1. WHILE the session is open, the latest Step_Record is not a Goal_Match and the Visit_Trace holds fewer than `maxSteps` steps, THE Visit_Runner SHALL run one Decision_Turn and act on its Caller_Action.
2. WHEN a Decision_Turn calls the Llm_Client, THE Visit_Runner SHALL pass the decision messages with the `temperature` and `maxTokens` from the Visit_Options.
3. WHEN the Action_Normalizer rejects a Model_Reply, THE Visit_Runner SHALL record a Decision_Failure holding the index of the latest step, the Error_Value and the first 500 code points of the reply.
4. IF the Action_Normalizer rejects all `1 + maxDecisionRetries` replies of a Decision_Turn, THEN THE Visit_Runner SHALL end the visit with the Visit_Outcome `decision_failed`.
5. WHEN a Decision_Turn yields a Caller_Action of kind `input`, THE Visit_Runner SHALL send the Keypad_Input with the Phone_Package's `sendInput` and append a Trace_Step holding action `input` with that input, the Thought, and decision metadata with the number of Llm_Client calls in that turn and the Repair_Tags.
6. WHEN a Decision_Turn yields a Caller_Action of kind `hang_up`, THE Visit_Runner SHALL end the visit with the Visit_Outcome `hung_up`, store the Thought as `finalThought` and send no request.
7. WHEN the latest Step_Record is a Goal_Match, THE Visit_Runner SHALL end the visit with the Visit_Outcome `goal_reached`, checking for a Goal_Match before checking the session status.
8. IF the Llm_Client returns an Error_Value, THEN THE Visit_Runner SHALL end the visit with the Visit_Outcome `llm_error`, keep the Trace_Steps recorded so far and store the Error_Value in the Visit_Trace's `error`.
9. IF `sendInput` or `redial` returns an Error_Value, THEN THE Visit_Runner SHALL end the visit with the Visit_Outcome `phone_rejected` and store the Error_Value in the Visit_Trace's `error`.
10. WHEN the Visit_Trace holds `maxSteps` steps and the visit needs another phone step (an input or a wanted redial), THE Visit_Runner SHALL end the visit with the Visit_Outcome `budget_exhausted`.
11. WHEN the session status is `ended`, `dropped`, `expired` or `failed` and Requirement 16 calls for no redial, THE Visit_Runner SHALL end the visit with the Visit_Outcome equal to that status.

### Requirement 16: Drop and redial

**User Story:** As a QA developer, I want a caller who redials after a drop to do so exactly as their persona says, so that drop-and-redial runs (and the double charge they expose) are reproducible.

#### Acceptance Criteria

1. WHEN the session status is a Redial_Trigger listed in the Persona's `behaviour.redialOn`, the visit has made fewer than `behaviour.maxRedials` redials and the Visit_Trace holds fewer than `maxSteps` steps, THE Visit_Runner SHALL redial with the Phone_Package's `redial` without calling the Llm_Client.
2. WHEN the Visit_Runner redials, THE Visit_Runner SHALL append a Trace_Step with action `redial`, the Persona's `voice.onRedial` as its Thought and decision metadata null, and increase the Visit_Trace's `redials` by 1.
3. THE Visit_Runner SHALL treat the status `ended` as final and redial only after a Redial_Trigger.
4. WHERE the Persona's `behaviour.redialOn` is empty, THE Visit_Runner SHALL end the visit at the first closed session.
5. FOR ALL Scripted_Gateways (including networks with `dropProbability` 0 or 1), Stub_Llm scripts and Persona behaviours, the Visit_Trace SHALL hold from 1 to `maxSteps` steps and at most `behaviour.maxRedials` redials, and every redial step SHALL directly follow a Step_Record whose status is listed in `behaviour.redialOn` (budget and redial property).

### Requirement 17: Visit trace

**User Story:** As the evidence package, the eval and the replay demo, I want a plain-data trace that pairs each phone record with the caller's action and thought, so that measurements can be derived, committed and replayed.

#### Acceptance Criteria

1. THE Visit_Trace SHALL hold `personaId`, `goal`, `seed`, `serviceCode`, `phoneNumber`, `steps`, `outcome`, `goalReached`, `redials`, `llmCalls`, `finalThought`, `decisionFailures`, and an `error` field that is present exactly when the Visit_Outcome is `llm_error` or `phone_rejected`.
2. THE Visit_Runner SHALL copy each Step_Record that the Phone_Package returns into its Trace_Step unchanged and in order, so the first Trace_Step is the dial.
3. FOR ALL Scripted_Gateways and Stub_Llm scripts, the records in the Visit_Trace SHALL equal the Step_Records the Phone_Package returned, `steps[i].record.stepIndex` SHALL equal `i`, and each input step's `input` SHALL equal its record's `input` (trace fidelity property).
4. THE Visit_Trace SHALL set `goalReached` to true exactly when the Visit_Outcome is `goal_reached`.
5. FOR ALL Scripted_Gateways and Stub_Llm scripts, `goalReached` SHALL be true exactly when some Step_Record in the Visit_Trace is a Goal_Match, and in that case the Goal_Match SHALL be the last step (goal detection property).
6. THE Visit_Trace SHALL set `llmCalls` to the number of Llm_Client calls made during the visit, including the calls of rejected replies.
7. THE Visit_Trace SHALL be plain JSON data with no `undefined`, `NaN` or function value, leaving out optional fields that are absent.
8. FOR ALL Personas, Phone_Configs, Scripted_Gateways and Stub_Llm scripts, two runs of the Visit_Runner with the same inputs SHALL produce deep-equal Visit_Traces, and each Visit_Trace SHALL survive `JSON.parse(JSON.stringify(trace))` unchanged (replay property).

### Requirement 18: Report normalizer

**User Story:** As the guard, I want each complaint with the evidence ids the model actually wrote, so that I can judge every complaint against the run's measurements.

#### Acceptance Criteria

1. WHEN the Report_Normalizer receives a Model_Reply, THE Report_Normalizer SHALL remove noise as in Requirement 9.1 and use the first JSON candidate that parses to an object with a complaints alias from the Report_Aliases, or to an array of objects.
2. WHEN the Report_Normalizer reads a complaint object, THE Report_Normalizer SHALL take the complaint's text from a text alias, trimmed and cut to `maxComplaintLength` code points, and skip the item when that text is empty.
3. WHEN the Report_Normalizer reads a complaint's kind, THE Report_Normalizer SHALL take the kind alias string trimmed and lowercased, or null when it is missing or empty, without checking it against any kind list.
4. WHEN the Report_Normalizer reads a complaint's citations, THE Report_Normalizer SHALL collect the Evidence_Id_Tokens in the cites alias value (a string or an array of strings) and then those in the complaint's text, write each in canonical form, and keep each id once in first-seen order.
5. WHEN the reply holds a summary alias string, THE Report_Normalizer SHALL return that string trimmed as `summary`, and null otherwise.
6. IF the reply holds no usable JSON, THEN THE Report_Normalizer SHALL turn each non-empty bullet or numbered line into a complaint, take its kind from an explicit `kind: x` token, else from the first snake_case word in the line, else null, and add `regex_fallback`.
7. THE Report_Normalizer SHALL return at most `maxComplaints` Raw_Complaints, with ids `C1`, `C2`, ... in order.
8. THE Report_Normalizer SHALL return a Normalized_Report for every string without throwing or returning an error, and an unreadable reply SHALL give zero complaints and the Repair_Tag `regex_fallback`.
9. FOR ALL strings, every id in every Raw_Complaint's `cites` SHALL occur in the reply as an Evidence_Id_Token, and the Report_Normalizer SHALL return without throwing (citation provenance property).

### Requirement 19: Report drafting

**User Story:** As a QA developer, I want each caller to write their complaints after the visit in their own voice, citing measurements, so that the guard can prove or reject each one.

#### Acceptance Criteria

1. THE Report_Drafter SHALL default the Report_Options to `temperature` 0.2, `maxTokens` 700, `maxComplaints` 10, `maxComplaintLength` 300, `maxTraceSteps` 24 and `maxRawChars` 4000, defined in one place (`DEFAULT_REPORT_OPTIONS`).
2. IF a Report_Options value is outside its range (`temperature` from 0 to 2, `maxTokens` an integer from 64 to 4096, `maxComplaints` an integer from 1 to 20, `maxComplaintLength` an integer from 40 to 600, `maxTraceSteps` an integer from 1 to 60, `maxRawChars` an integer from 200 to 20000), THEN THE Report_Drafter SHALL return `invalid_report_options` with `field` set to that option's name and make no Llm_Client call.
3. WHEN the Report_Drafter runs with valid Report_Options, THE Report_Drafter SHALL make exactly one Llm_Client call, with report messages that are separate from the visit's decision messages.
4. THE Prompt_Builder SHALL build the report messages from the Persona's `name`, `role` and `voice.register`, the Goal's `instruction`, the Visit_Outcome, a condensed form of the most recent `maxTraceSteps` Trace_Steps, and one line `{id} {kind}: {summary}` per Evidence_Item_Like.
5. THE Prompt_Builder SHALL tell the model in the report messages to name the measurement kind of each complaint, cite the ids that show it, still state a complaint that no measurement shows with `"cites": []`, cite only ids from the list, and answer with one JSON object of the form `{"summary": ..., "complaints": [{"kind": ..., "text": ..., "cites": [...]}]}`.
6. WHEN the Llm_Client returns a Model_Reply, THE Report_Drafter SHALL return a Draft_Report with the Persona's `id` as `personaId`, the `summary`, `complaints` and Repair_Tags from the Report_Normalizer, and `raw` set to the first `maxRawChars` code points of the reply.
7. IF the Llm_Client returns an Error_Value, THEN THE Report_Drafter SHALL return that Error_Value unchanged.
8. THE Report_Drafter SHALL copy each complaint's citations exactly as the Report_Normalizer read them, keeping ids that match no Evidence_Item_Like (for example `E99`) and keeping `cites` empty for a complaint that cites nothing.
9. THE Report_Drafter SHALL use the Evidence_Item_Likes only to build the report messages, leaving the list and its items unmodified.
10. FOR ALL lists of Evidence_Item_Likes and a fixed Stub_Llm reply, THE Report_Drafter SHALL return the same `complaints` (evidence independence property).
11. THE Draft_Report SHALL hold exactly `personaId`, `summary`, `complaints`, `repairs` and `raw`, and each Raw_Complaint SHALL hold exactly `id`, `text`, `kind` and `cites`, leaving the haunting-or-whisper verdict to the Guard.
12. THE Callers_Package SHALL define Evidence_Item_Like locally and accept any value assignable to it, so that the Evidence_Package can import `VisitTrace` from the Callers_Package without an import cycle.

### Requirement 20: Secrets, synthetic data and URL handling

**User Story:** As a maintainer of a public repository, I want keys kept out of every trace, report, error and log, and only synthetic data in persona files and fixtures, so that nothing a stranger reads leaks a secret or a real person's details.

#### Acceptance Criteria

1. THE Openai_Client SHALL keep the API key only inside the closure created by `createOpenAiCompatibleClient` and expose only the `complete` method, so that `JSON.stringify` of the client holds no key.
2. THE Openai_Client SHALL send the API key only as the value of the `Authorization` header.
3. THE Openai_Client SHALL build every Error_Value message from a fixed set of strings that never contains the API key, the base URL, the model name, a header, the request body or the response body.
4. THE Llm_Config_Reader SHALL name a failing variable only in `field` and build its messages from fixed text that never contains a variable's value.
5. FOR ALL API keys, base URLs, model names and Llm_Requests, every Error_Value the Openai_Client returns SHALL carry a message from its fixed set that contains none of the key, the URL or the request body, and the Openai_Client SHALL send the `Authorization` header exactly when a non-empty key is configured (no-leak property).
6. THE Callers_Package SHALL keep API keys, LLM base URLs, model names and request headers out of every Visit_Trace, Draft_Report and Error_Value it returns and out of every log line it writes.
7. THE Callers_Package SHALL include `packages/callers/.env.example` listing `GHOST_LLM_BASE_URL`, `GHOST_LLM_MODEL`, `GHOST_LLM_API_KEY` and `GHOST_LLM_TIMEOUT_MS` with empty values.
8. THE Persona_Files and the Callers_Test_Suite fixtures SHALL use only synthetic personal data: phone numbers from the Synthetic_Range, obviously synthetic account numbers such as `0000000001`, invented names such as `ADA OKAFOR` and test PINs such as `1234`.
9. THE Visit_Runner SHALL send the Gateway only Keypad_Inputs returned by the Action_Normalizer, so that screen text from the service under test can change which keys are pressed and nothing else.
10. THE Callers_Package SHALL take the LLM base URL only from an Llm_Config and reach a USSD_Service only through an injected Gateway, choosing no URL itself.

### Requirement 21: Persona voice steering links the schema

**User Story:** As a Kiro user editing persona files, I want the persona voice steering to link the live schema file, so that the agent sees the real field list instead of a TODO.

#### Acceptance Criteria

1. WHEN `packages/callers/src/schema.ts` exists, THE Persona_Voice_Steering SHALL have its TODO paragraph replaced by one line holding `#` immediately followed by `[[file:packages/callers/src/schema.ts]]`, with the rest of the file unchanged.
