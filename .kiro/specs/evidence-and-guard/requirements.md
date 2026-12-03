# Requirements Document

## Introduction

This spec turns a finished visit into proven hauntings. It adds three pure, browser-safe packages and one app:

- `@ghost-callers/evidence` (`packages/evidence`) measures a Visit_Trace and the bank's test ledger and numbers each finding `E1`, `E2`, ... as an immutable receipt.
- `@ghost-callers/guard` (`packages/guard`) applies the five-row rule table of `guard-principle.md` to each complaint the caller wrote and returns a haunting or a whisper with its reason.
- `@ghost-callers/report` (`packages/report`) builds the JSON-safe Run_Report, the tombstone epitaph or the `LINE EXORCISED · 0 HAUNTINGS` stamp, and the Markdown bug receipt behind the web demo's `Copy Bug Receipt` button.
- `@ghost-callers/cli` (`apps/cli`) runs `ghost-callers haunt <url>`: visit, ledger read, evidence, report draft, guard, Run_Report, and an exit code that CI can read.

The upstream APIs already exist and are reused by name: `runVisit`, `VisitTrace`, `TraceStep`, `VisitOutcome`, `Persona`, `personaPhoneConfig`, `draftReport`, `DraftReport` and `RawComplaint` in `@ghost-callers/callers`; `StepRecord`, `PhoneConfig`, `validatePhoneConfig` and `createGatewayAdapter` in `@ghost-callers/phone`; `ScreenMeasurement`, `detectWayBack` and `classifyInput` in `@ghost-callers/protocol`; and the `LedgerState` and `Debit` types, the `GET /__test/ledger?mode=<mode>` route and the eight `PLANTED_BUGS` in `apps/haunted-bank`.

Decisions in this draft:

- **Menu depth is measured on screen text.** The Step_Record's `menuDepth` counts every step of a session, so a balance check and the step back from it would push Mama Ngozi's fixed-mode transfer past her tolerance of 4. `deep_menu` uses Path_Depth instead, a service-agnostic navigation-stack measure that resets when the Root_Screen reappears, steps back when the screen is already on the path or the input is the `0` or `00` back key (via the Protocol_Package's `classifyInput`), and ignores a screen re-shown with a hint line. The broken send-money path then reaches depth 6 and the fixed path depth 4.
- **The persona files gain one Goal fact.** The fixed bank's confirm screen names the payee (`ADA OKAFOR`) but not the account number, so `unclear_confirmation` needs a `recipientName` fact. This changes the three persona files and caller-engine Requirement 5.9 (Requirement 7.1 below).
- **The CLI passes only the debits made during the visit.** The bank's in-memory ledger keeps debits from earlier runs, and the same seed gives the same session ids. The CLI reads the ledger before and after the visit and passes the new debits only; the Evidence_Collector also keeps only this caller's debits from this visit's sessions.
- **Three outcomes are inconclusive.** `decision_failed`, `llm_error` and `phone_rejected` mean the caller engine stopped the visit, not the service. They record no `goal_not_completed`, end in an `inconclusive` Ending instead of an exorcism, and make the CLI exit 1.
- **Exit codes:** 0 for a completed run, 3 for proven hauntings with `--fail-on-haunting`, 2 for usage and configuration errors, 1 for run failures. A run failure takes precedence over a haunting.
- **One flag beyond the requested command:** `--service-code <code>`, default `*919#`, so a developer's own service receives its own code in the `serviceCode` field.
- **The PIN fact is masked** as `****` in evidence summaries, epitaphs and bug receipts. The Run_Report keeps the raw trace, which holds the synthetic test PIN, because offline re-scoring needs it.
- **Timing summaries state the measured value, not the limit.** The Visit_Trace doesn't hold the resolved protocol config; the `replyLate` flag and the `expired` status are the receipts, and the Run_Report keeps the Phone_Config.

Known limitations:

- `input_kills_session` (planted bug 4) stays out of reach for the shipped callers, as caller-engine records: inputs are limited to `0`-`9` and `#`, and no shipped Lens lists the kind. The measurement still exists for future callers.
- Path_Depth, PIN_Prompt and Accepted_Input read screen wording. A service that words its screens differently can lead to a missed receipt.
- `goal_not_completed` also fires when a weak model wanders until `budget_exhausted`. The eval counts these runs.

Out of scope: the eval harness and its offline scorer script, `apps/web` (cards, `Copy Bug Receipt` button, PBT matrix), the MCP server, the CI workflow, hooks, Tolu, property tests other than Guard Soundness, and manifest, tsconfig and import-purity meta-tests.

## Glossary

- **Evidence_Package**: the workspace package `@ghost-callers/evidence` in `packages/evidence`.
- **Guard_Package**: the workspace package `@ghost-callers/guard` in `packages/guard`.
- **Report_Package**: the workspace package `@ghost-callers/report` in `packages/report`.
- **Pure_Package**: the Evidence_Package, the Guard_Package or the Report_Package.
- **CLI**: the workspace package `@ghost-callers/cli` in `apps/cli`, which provides the `ghost-callers` command.
- **Runtime_File**: a file under a package's `src/` that is neither a `*.test.ts` file nor under `src/testing/`.
- **Protocol_Package**, **Phone_Package**, **Callers_Package**: the existing packages `@ghost-callers/protocol`, `@ghost-callers/phone` and `@ghost-callers/callers`.
- **Haunted_Bank**: the existing app `@ghost-callers/haunted-bank`, the `*919#` demo service with broken and fixed modes.
- **Visit_Runner**: the Callers_Package's `runVisit`.
- **Visit_Trace**: the Callers_Package's `VisitTrace`: `personaId`, `goal`, `seed`, `serviceCode`, `phoneNumber`, `steps`, `outcome` and the other fields of caller-engine Requirement 17.
- **Trace_Step**: one entry of a Visit_Trace's `steps`. An **input step** is a Trace_Step whose action kind is `input`.
- **Step_Record**: the Phone_Package's `StepRecord` inside a Trace_Step. This spec reads its `stepIndex`, `sessionId`, `input`, `screenText`, `replyKind`, `screen` (`encoding`, `length`, `limit`, `overLimit`), `serverMs`, `replyLate`, `elapsedSessionMs`, `wayBack.offersWayBack` and `status`.
- **Session**: the Step_Records that share one `sessionId`. A dial or a redial starts a new Session.
- **Visit_Outcome**: the Visit_Trace's `outcome`, one of the Callers_Package's `VisitOutcome` values.
- **Inconclusive_Outcome**: the Visit_Outcomes `decision_failed`, `llm_error` and `phone_rejected`.
- **Persona**: the Callers_Package's validated `Persona`. Its **Lens** is `persona.lens` (`evidenceKinds`, `menuDepthTolerance`).
- **Persona_Files**: `mama-ngozi.json`, `musa.json` and `chidi.json` in `packages/callers/personas/`.
- **Goal**: the Visit_Trace's `goal` (`id`, `instruction`, `facts`, `successText`). This spec reads the facts `amount`, `pin`, `recipientAccount` and `recipientName`.
- **Goal_Match**: a Step_Record whose `status` is `open` or `ended` and whose `screenText` contains the Goal's `successText`, ignoring case.
- **Draft_Report**: the Callers_Package's `DraftReport` (`personaId`, `summary`, `complaints`, `repairs`, `raw`).
- **Complaint**: a value with `id`, `text`, `kind` (string or null) and `cites` (list of strings). The Callers_Package's `RawComplaint` is a Complaint.
- **Evidence_Kind**: one of `over_length`, `slow_reply`, `session_timeout`, `deep_menu`, `no_way_back`, `input_kills_session`, `unclear_confirmation`, `pin_exposed`, `double_charge`, `goal_not_completed`.
- **Evidence_Kind_List**: the ten Evidence_Kinds in the order above.
- **Evidence_Item**: one receipt: `id`, `kind`, `stepIndex`, `sessionId`, `summary` and the measured values of its kind.
- **Evidence_Collector**: the function `collectEvidence` in the Evidence_Package.
- **Anchor_Step**: the Trace_Step an Evidence_Item points at, named by its `stepIndex`.
- **Ledger_Debit**: a debit with `id`, `phoneNumber`, `recipientAccount`, `amountNaira` and `sessionId`, matching the Haunted_Bank's `Debit`.
- **Ledger_Snapshot**: an object holding `debits`, a list of Ledger_Debits.
- **Visit_Debits**: the Ledger_Debits of a Ledger_Snapshot whose `phoneNumber` equals the Visit_Trace's `phoneNumber` and whose `sessionId` is the `sessionId` of some Step_Record in the Visit_Trace.
- **Wire_Amount**: a whole-naira amount written as on the USSD wire: `NGN`, a space and the digits with comma thousands separators, for example `NGN 5,000`.
- **Naira_Amount**: a whole-naira amount written for caller-side text: `₦`, then the digits with comma thousands separators, no space and no kobo, for example `₦5,000`.
- **Standalone_Digit_Run**: an occurrence of a string of digits inside a text with no ASCII digit directly before or after it.
- **PIN_Mask**: replacing every Standalone_Digit_Run occurrence of the Goal's `pin` fact with `****`. The text is unchanged when the Goal has no non-empty `pin` fact.
- **Screen_Label**: the first non-empty line of a screen text, trimmed, cut to 40 code points and passed through the PIN_Mask, or `(blank)` when the text has no non-empty line.
- **Root_Screen**: the `screenText` of the first Step_Record of a Session.
- **Path_Depth**: a number for each Step_Record with `replyKind` `CON`, computed per Session in step order over a path of screen texts that starts as the Root_Screen alone. The first `CON` Step_Record of the Session is the Root_Screen. For each later `CON` Step_Record, with screen text `t` and the input that produced it, the first matching rule updates the path: (1) a `t` equal to the Root_Screen resets the path to the Root_Screen alone; (2) a `t` that re-shows the path's last text (equal to it, or `t` ends with a line break followed by that last text, or that last text ends with a line break followed by `t`, the same screen re-shown after invalid input or with one added or removed hint line) leaves the path unchanged; (3) a `t` already on the path cuts the path back to end at its first occurrence; (4) otherwise, when the Protocol_Package's `classifyInput` classifies the input as `back` or `exit` (the input is `0` or `00`), the last text is removed when the path holds more than one text; (5) otherwise `t` is appended. The Path_Depth is the path length minus 1, so the Root_Screen has depth 0.
- **Offered_Option**: the leading number of a screen line that starts, after optional spaces, with one or two ASCII digits followed by `.`, `)` or `:`.
- **Selection_Screen**: a screen text with at least one Offered_Option other than `0` and `00`.
- **Accepted_Input**: on a Selection_Screen, an input equal to one of its Offered_Options or one that the Protocol_Package's `classifyInput` classifies as `back` or `exit`; on any other `CON` screen, an input made only of the digits `0` to `9`.
- **PIN_Prompt**: a Step_Record with `replyKind` `CON` whose `screenText` contains `PIN` as a whole word, ignoring case.
- **Amount_Shown**: a screen text that, after removing each comma that sits between two digits, holds the Goal's `amount` fact as a Standalone_Digit_Run.
- **Recipient_Shown**: a screen text that contains the Goal's `recipientName` fact, ignoring case, or holds its `recipientAccount` fact as a Standalone_Digit_Run.
- **Guard**: the function `applyGuard` in the Guard_Package.
- **Claimed_Kind**: a Complaint's `kind` lowercased, with each run of characters other than `a`-`z` and `0`-`9` replaced by `_` and leading and trailing `_` removed; null when `kind` is null or the result is empty.
- **Kind_Label**: the Claimed_Kind with each `_` replaced by a space, or `unspecified` when the Claimed_Kind is null.
- **Measured_Id**: a cited id equal to the `id` of an Evidence_Item in the evidence list given to the Guard.
- **Verdict**: the Guard's result for one Complaint: the Complaint, the verdict `haunting` or `whisper`, and the rule row (1 to 5) that decided it.
- **Haunting**: a Verdict `haunting`, holding the attached Evidence_Items.
- **Whisper**: a Verdict `whisper`, holding its reason.
- **Report_Builder**: the function `buildReport` in the Report_Package.
- **Run_Report**: the JSON-safe record of one run that the Report_Builder returns.
- **Run_Target**: the Run_Report's `target`: `serviceCode`, `url` and `mode`.
- **Ending**: the Run_Report's closing result: `tombstone` with an Epitaph, `exorcised` with a stamp and a rest line, or `inconclusive` with a line.
- **Epitaph**: the tombstone sentence for a haunted run, for example `Here lies Mama Ngozi, who tried to send ₦5,000 but timed out at 'Enter your 4-digit PIN'.`
- **Bug_Receipt**: the function `formatBugReceiptMarkdown` in the Report_Package and the Markdown issue text it returns.
- **Callback_URL**: the `<url>` argument of the CLI, the USSD service to haunt.
- **Ledger_URL**: the `--ledger-url` argument of the CLI, for example the Haunted_Bank's `/__test/ledger?mode=broken`, which exists only outside production mode.
- **Gateway_Adapter**: the Phone_Package's `createGatewayAdapter` in `@ghost-callers/phone/gateway`.
- **Llm_Config_Reader**: the Callers_Package's `llmConfigFromEnv` in `@ghost-callers/callers/openai`.
- **Persona_Loader**: the Callers_Package's `loadPersonas` in `@ghost-callers/callers/personas`.
- **Phone_Config_Builder**: the Callers_Package's `personaPhoneConfig`.
- **Report_Drafter**: the Callers_Package's `draftReport`.
- **Env_Object**: the record of environment variable names to values that the CLI reads.
- **Usage_Error**: a bad command line or configuration found before any request is sent.
- **Run_Failure**: a failure after the arguments were accepted, listed in Requirement 16.4.
- **Synthetic_Range**: the phone numbers `+2348000000001` to `+2348000000099` in E.164 form.
- **Evidence_Test_Suite**, **Guard_Test_Suite**, **Report_Test_Suite**, **CLI_Test_Suite**: the Vitest and fast-check tests of the Evidence_Package, Guard_Package, Report_Package and CLI. Together they are the **Test_Suites**.

## Requirements

### Requirement 1: Package wiring and boundaries

**User Story:** As a Ghost Callers developer, I want evidence, guard and report as pure packages and the CLI as the only part that touches the network, so that the web demo can import the scoring code and the eval can re-run it offline.

#### Acceptance Criteria

1. THE Evidence_Package SHALL be the workspace package `@ghost-callers/evidence` in `packages/evidence`, with workspace dependencies only on the Protocol_Package, the Phone_Package and the Callers_Package.
2. THE Guard_Package SHALL be the workspace package `@ghost-callers/guard` in `packages/guard`, with a workspace dependency only on the Evidence_Package.
3. THE Report_Package SHALL be the workspace package `@ghost-callers/report` in `packages/report`, with workspace dependencies only among the Protocol_Package, the Phone_Package, the Callers_Package, the Evidence_Package and the Guard_Package.
4. THE CLI SHALL be the workspace package `@ghost-callers/cli` in `apps/cli`, providing the command `ghost-callers` as a `bin` entry that Node runs from `dist/` without a `--conditions` flag, and listing the Haunted_Bank only as a devDependency.
5. THE Pure_Package Runtime_Files SHALL import only ECMAScript built-ins and the root entries of workspace packages, and SHALL reference no `node:*` module, `fetch`, `process`, `Date.now`, `setTimeout`, `Math.random` or DOM API.
6. THE Pure_Package Runtime_Files SHALL import nothing from `@ghost-callers/callers/openai`, `@ghost-callers/callers/personas`, `@ghost-callers/phone/gateway`, any app or any `src/testing/` folder.
7. THE Evidence_Package, the Guard_Package, the Report_Package and the CLI SHALL add no external dependency, so that the `catalog:` block of `pnpm-workspace.yaml` stays unchanged.
8. THE Evidence_Package, the Guard_Package, the Report_Package and the CLI SHALL follow the export conditions, the two-tsconfig layout and the `typecheck` and `build` scripts set out in `tech.md`.

### Requirement 2: Evidence kinds

**User Story:** As a Ghost Callers developer, I want the ten evidence kinds defined once, so that the collector, the guard and the report can't disagree about what a kind is.

#### Acceptance Criteria

1. THE Evidence_Package SHALL define, in `packages/evidence/src/kinds.ts`, one constant `EVIDENCE_KINDS` holding exactly the Evidence_Kind_List in its order, and the type `EvidenceKind` as the union of its entries.
2. THE Evidence_Package SHALL export a function `isEvidenceKind` that returns true for each of the ten Evidence_Kinds and false for every other string.
3. THE Evidence_Collector SHALL give every Evidence_Item a `kind` from the Evidence_Kind_List.

### Requirement 3: Evidence collection

**User Story:** As the guard, I want one deterministic, numbered list of measurements per visit that only the simulator side creates, so that every proven haunting points at a receipt no model wrote.

#### Acceptance Criteria

1. THE Evidence_Collector SHALL be the function `collectEvidence(trace, persona, ledgerSnapshot?)`, which returns a list of Evidence_Items for every Visit_Trace, Persona and optional Ledger_Snapshot without throwing.
2. THE Evidence_Collector SHALL give each Evidence_Item the fields `id`, `kind`, `stepIndex` (its Anchor_Step), `sessionId` (the Anchor_Step's Session), `summary` and the measured values listed for its kind in Requirements 4 to 8.
3. THE Evidence_Collector SHALL derive evidence only from the Step_Records, `goal`, `phoneNumber` and `outcome` of the Visit_Trace, the Persona's Lens and the Ledger_Snapshot, and SHALL read no thought, decision metadata, `finalThought`, `decisionFailures` or Draft_Report.
4. THE Evidence_Collector SHALL record a measurement only when its Evidence_Kind is listed in the Lens's `evidenceKinds`, and SHALL ignore Lens entries that are not Evidence_Kinds.
5. THE Evidence_Collector SHALL order the Evidence_Items by Anchor_Step index, then by position in the Evidence_Kind_List, then by the order in which the measurements were found, and SHALL assign the ids `E1`, `E2`, ... `En` in that order.
6. THE Evidence_Collector SHALL return the list and every Evidence_Item, nested values included, frozen with `Object.freeze`.
7. THE Evidence_Collector SHALL return deep-equal lists for the same Visit_Trace, Persona and Ledger_Snapshot, and each list SHALL survive `JSON.parse(JSON.stringify(list))` unchanged.
8. THE Evidence_Collector SHALL take every limit from the Step_Records (the screen measurement's `limit`, `replyLate` and `status`) and from the Lens's `menuDepthTolerance`, and SHALL hold no screen, timing or depth limit of its own.
9. THE Evidence_Collector SHALL build each summary from fixed text filled with Step_Record values, Screen_Labels and Wire_Amounts, SHALL quote no caller input in it, and SHALL pass it through the PIN_Mask.

### Requirement 4: Screen evidence

**User Story:** As Mama Ngozi or Chidi, I want screens that overflow my phone or trap me with no way back recorded, so that my complaint about them can be proven.

#### Acceptance Criteria

1. WHEN a Step_Record's `screen.overLimit` is true, THE Evidence_Collector SHALL record an `over_length` Evidence_Item anchored at that step, holding the screen's `length`, `limit` and `encoding`, with the summary `step {i} screen '{Screen_Label}' is {length} {unit}, limit {limit}`, where `{unit}` is `septets` for `gsm7` and `UCS-2 units` for `ucs2`.
2. WHEN a Step_Record has `replyKind` `CON` and `wayBack.offersWayBack` false, THE Evidence_Collector SHALL record a `no_way_back` Evidence_Item anchored at that step, with the summary `step {i} screen '{Screen_Label}' offers no 0 or 00`.
3. WHEN several Step_Records of one visit share the same `screenText` and the same finding of criterion 1 or 2, THE Evidence_Collector SHALL record that finding only at the first of those steps.

### Requirement 5: Timing evidence

**User Story:** As Mama Ngozi on a weak 2G line, I want late replies and a session that died under me recorded, so that the service can't blame my reading speed without proof.

#### Acceptance Criteria

1. WHEN a Step_Record's `replyLate` is true, THE Evidence_Collector SHALL record a `slow_reply` Evidence_Item anchored at that step, holding `serverMs`, with the summary `step {i} reply '{Screen_Label}' took {seconds} s`, where `{seconds}` is `serverMs` divided by 1000 with one decimal place.
2. WHEN a Step_Record's `status` is `expired`, THE Evidence_Collector SHALL record a `session_timeout` Evidence_Item anchored at that step, holding `elapsedSessionMs`, with the summary `session expired at {seconds} s on '{Screen_Label}'`, where `{seconds}` is `elapsedSessionMs` divided by 1000 with one decimal place.
3. WHEN the expired Step_Record's `screenText` is empty, THE Evidence_Collector SHALL take the `session_timeout` Screen_Label from the previous step's `screenText`, which is the screen the caller was reading.

### Requirement 6: Navigation evidence

**User Story:** As a caller with a menu-depth tolerance, I want menus deeper than I can manage and inputs that end my session recorded, so that a long or unforgiving menu is a receipt.

#### Acceptance Criteria

1. WHEN the Path_Depth of a Step_Record exceeds the Lens's `menuDepthTolerance`, THE Evidence_Collector SHALL record one `deep_menu` Evidence_Item for that Session, anchored at the Session's first step whose Path_Depth exceeds the tolerance, holding the Session's highest Path_Depth and the tolerance, with the summary `reached {depth} screens below the first menu, tolerance {tolerance}`.
2. THE Evidence_Collector SHALL measure `deep_menu` from the Path_Depth and not from the Step_Record's `menuDepth` field, because `menuDepth` counts every step of a Session, including a balance check and the step back from it.
3. WHEN an input step's Step_Record has `replyKind` `END`, is not a Goal_Match, and holds an input that is not an Accepted_Input for the previous step's `screenText`, THE Evidence_Collector SHALL record an `input_kills_session` Evidence_Item anchored at that step, holding the previous step's index, with the summary `step {i} input ended the session at '{Screen_Label}'`, taking the Screen_Label from the previous step's `screenText`.

### Requirement 7: Confirmation and PIN evidence

**User Story:** As Chidi, I want the PIN screen checked for whether I was first shown the amount and who gets the money, and every later screen checked for my PIN, so that unsafe confirmations are receipts.

#### Acceptance Criteria

1. THE Callers_Package SHALL ship Persona_Files whose Goal facts are exactly `recipientAccount` `0000000001`, `recipientName` `ADA OKAFOR`, `amount` `5000` and `pin` `1234`, replacing the three-fact list of caller-engine Requirement 5.9, with the caller-engine persona tests updated to match.
2. WHEN a Session's first PIN_Prompt appears and, among the screens of that Session up to and including the PIN_Prompt, no screen is Amount_Shown or no screen is Recipient_Shown, THE Evidence_Collector SHALL record an `unclear_confirmation` Evidence_Item anchored at the PIN_Prompt, holding the booleans `amountShown` and `recipientShown`, with the summary `step {i} asks for the PIN before showing {missing}`, where `{missing}` is `the amount`, `the recipient` or `the amount and the recipient`.
3. IF the Goal has no `amount` fact, or has neither a `recipientName` nor a `recipientAccount` fact, THEN THE Evidence_Collector SHALL record no `unclear_confirmation` Evidence_Item.
4. WHEN a Step_Record at or after the first input step whose input equals the Goal's `pin` fact has a `screenText` that holds the `pin` fact as a Standalone_Digit_Run, THE Evidence_Collector SHALL record a `pin_exposed` Evidence_Item anchored at that step, once per distinct `screenText`, with the summary `step {i} screen '{Screen_Label}' shows the PIN`.
5. IF the Goal has no non-empty `pin` fact, THEN THE Evidence_Collector SHALL record no `pin_exposed` Evidence_Item.

### Requirement 8: Ledger and outcome evidence

**User Story:** As Musa, I want a second debit after my redial proven from the bank's ledger, and an unfinished visit recorded, so that the double charge is a receipt and not my word against the bank's.

#### Acceptance Criteria

1. THE Evidence_Package SHALL define the Ledger_Snapshot type as an object holding `debits`, a list of Ledger_Debits, so that the Haunted_Bank's `LedgerState` for one mode is assignable to it without the Evidence_Package importing the Haunted_Bank.
2. WHEN two or more Visit_Debits share the same `recipientAccount` and `amountNaira`, THE Evidence_Collector SHALL record one `double_charge` Evidence_Item for that group, anchored at the last step of the visit, holding the group's Ledger_Debits, with the summary `{n} debits of {Wire_Amount} to {recipientAccount} in one visit ({debit ids})`, listing the debit ids joined with `, `.
3. THE Evidence_Collector SHALL count only Visit_Debits for `double_charge`, so that debits made by another phone number or in a Session outside the Visit_Trace are never counted.
4. IF no Ledger_Snapshot is given, THEN THE Evidence_Collector SHALL record no `double_charge` Evidence_Item.
5. WHEN the Visit_Outcome is neither `goal_reached` nor an Inconclusive_Outcome, THE Evidence_Collector SHALL record a `goal_not_completed` Evidence_Item anchored at the last step, holding the Visit_Outcome, with the summary `never saw '{successText}'; the visit ended as {outcome} at step {i}`.
6. WHEN the Visit_Outcome is an Inconclusive_Outcome, THE Evidence_Collector SHALL record no `goal_not_completed` Evidence_Item, because the caller engine and not the service stopped the visit.

### Requirement 9: Guard rule table

**User Story:** As a QA developer, I want every complaint judged by the five fixed rows of the guard principle, so that "proven" always means a matching measurement exists.

#### Acceptance Criteria

1. THE Guard SHALL be the function `applyGuard(complaints, evidence)`, which returns exactly one Verdict per Complaint, in the order of the complaints, each holding the Complaint unchanged, the verdict `haunting` or `whisper` and the rule row that decided it.
2. THE Guard SHALL check the rows of criteria 3 to 7 in that order and let the first row that matches decide the Verdict.
3. IF a Complaint's `cites` is empty, THEN THE Guard SHALL return a Whisper with rule 1 and the reason `cites no measurement`.
4. IF none of a Complaint's cited ids is a Measured_Id, THEN THE Guard SHALL return a Whisper with rule 2 and the reason `cites {ids}, which was never measured` for one cited id or `cites {ids}, which were never measured` for several, where `{ids}` lists the cited ids joined with `, `.
5. IF a Complaint's Claimed_Kind is null or is not an Evidence_Kind, THEN THE Guard SHALL return a Whisper with rule 3 and the reason `'{Kind_Label}' isn't measurable`.
6. IF none of a Complaint's Measured_Ids belongs to an Evidence_Item whose `kind` equals the Claimed_Kind, THEN THE Guard SHALL return a Whisper with rule 4 and the reason `cites {items}, which doesn't show {Claimed_Kind}` for one Measured_Id or `cites {items}, which don't show {Claimed_Kind}` for several, where `{items}` lists each Measured_Id as `{id} ({kind})` joined with `, `.
7. WHEN at least one of a Complaint's Measured_Ids belongs to an Evidence_Item whose `kind` equals the Claimed_Kind, THE Guard SHALL return a Haunting with rule 5 and attach every such Evidence_Item in cite order, taken unchanged from the evidence list.
8. THE Guard SHALL list ids in every reason in cite order, each id once.
9. THE Guard SHALL hold its kind mapping as a record keyed by every Evidence_Kind, in which each Claimed_Kind is proven only by Evidence_Items of that same kind, so that a kind added to `kinds.ts` without a guard entry fails the typecheck.

### Requirement 10: Guard purity and soundness

**User Story:** As a judge reading a report, I want the guard to be plain deterministic code that no model can sway, so that every haunting on screen is proven.

#### Acceptance Criteria

1. THE Guard SHALL compute each Verdict as a pure function of the Complaint's `cites` and `kind` and the evidence list, with no LLM call, network access, randomness or clock, and without reading the Complaint's `text`.
2. THE Guard SHALL leave the complaints, the evidence list and every Evidence_Item unmodified, and SHALL create no Evidence_Item.
3. THE Guard SHALL give every Whisper a non-empty reason and return a Verdict for every Complaint, so that no complaint is dropped.
4. THE Guard SHALL return deep-equal Verdicts for deep-equal inputs.
5. FOR ALL lists of Complaints and all lists of Evidence_Items with distinct ids and kinds from the Evidence_Kind_List, a Complaint's Verdict SHALL be a Haunting if and only if the Complaint cites at least one id of an Evidence_Item in the list whose `kind` equals the Complaint's Claimed_Kind (Guard Soundness property).
6. THE Guard_Test_Suite SHALL check the Guard Soundness property with fast-check over at least 100 generated cases from a fixed seed, and SHALL keep the property, its case count and its generators as specified here, whatever the results of any eval run.

### Requirement 11: Run report

**User Story:** As the eval and the replay demo, I want one JSON report per run that holds everything the guard needs, so that anyone can re-score a committed run without a model.

#### Acceptance Criteria

1. THE Report_Builder SHALL be the function `buildReport(input)`, which takes the Persona, the Phone_Config, the Run_Target, the Visit_Trace, the Ledger_Snapshot or null, the Evidence_Items, the Draft_Report and the Verdicts, and returns a Run_Report without throwing.
2. THE Run_Report SHALL hold `schemaVersion` 1, `persona`, `phoneConfig`, `target`, `trace`, `ledgerDebits` (the debits of the Ledger_Snapshot passed to the Evidence_Collector, or null when no ledger was read), `evidence`, `draft` (including `raw`), `verdicts`, the counts `hauntings` and `whispers`, `goalReached`, `outcome` and the Ending.
3. THE Report_Builder SHALL set `hauntings` to the number of Haunting Verdicts and `whispers` to the number of Whisper Verdicts.
4. THE Run_Report SHALL be plain JSON data with no `undefined`, `NaN`, `Infinity` or function value, and SHALL survive `JSON.parse(JSON.stringify(report))` unchanged.
5. WHEN the Evidence_Collector receives the `trace`, `persona` and `ledgerDebits` of a Run_Report read back from JSON, THE Evidence_Collector SHALL return a list deep-equal to the report's `evidence`.
6. WHEN the Guard receives the `draft.complaints` and `evidence` of a Run_Report read back from JSON, THE Guard SHALL return Verdicts deep-equal to the report's `verdicts`.
7. THE Report_Builder SHALL use no clock, randomness or I/O, SHALL return deep-equal Run_Reports for deep-equal inputs, and SHALL put no timestamp in the Run_Report.
8. THE Run_Report SHALL hold no API key, LLM base URL, LLM model name, request header, or userinfo, query or fragment of the Callback_URL.

### Requirement 12: Endings

**User Story:** As a demo viewer, I want each run to end with a tombstone for a haunted line or an exorcism stamp for a clean one, so that the result reads at a glance.

#### Acceptance Criteria

1. WHEN the Run_Report holds at least one Haunting, THE Report_Builder SHALL set the Ending to `tombstone` with an Epitaph.
2. WHEN the Run_Report holds no Haunting and the Visit_Outcome is not an Inconclusive_Outcome, THE Report_Builder SHALL set the Ending to `exorcised` with the stamp `LINE EXORCISED · 0 HAUNTINGS` and a rest line.
3. WHEN the Ending is `exorcised`, THE Report_Builder SHALL set the rest line to `Transfer cleared. This caller rests in peace.` when the goal was reached and the Goal has an `amount` fact, and to `This caller rests in peace.` otherwise.
4. WHEN the Run_Report holds no Haunting and the Visit_Outcome is an Inconclusive_Outcome, THE Report_Builder SHALL set the Ending to `inconclusive` with the line `This run was inconclusive. No verdict.`
5. THE Report_Builder SHALL write the Epitaph as `Here lies {name}, who {goal clause} but {cause clause}.`, where `{name}` is the Persona's `name`.
6. THE Report_Builder SHALL write the goal clause as `sent {Naira_Amount}` when the goal was reached or `tried to send {Naira_Amount}` when it was not, where the Goal's `amount` fact is a whole number of naira, and as `reached the goal` or `tried to reach the goal` when the Goal has no such fact.
7. WHEN the goal was not reached and the Visit_Outcome is `expired`, `dropped`, `ended`, `hung_up`, `budget_exhausted` or `failed`, THE Report_Builder SHALL write the cause clause as the fixed phrase for that outcome followed by ` at '{Screen_Label}'`, taking the Screen_Label from the last non-empty screen text in the Visit_Trace, so that an expiry on the PIN screen reads `Here lies Mama Ngozi, who tried to send ₦5,000 but timed out at 'Enter your 4-digit PIN'.`
8. WHEN the goal was reached or the Visit_Outcome is an Inconclusive_Outcome, THE Report_Builder SHALL write the cause clause as the fixed phrase for the Claimed_Kind of the first Haunting.
9. THE Report_Builder SHALL take the cause phrases from fixed tables keyed by every Visit_Outcome listed in criterion 7 and by every Evidence_Kind, with `timed out` for `expired`, each phrase describing what the service did to the caller and none mocking the caller (`persona-voice.md`).
10. THE Report_Builder SHALL write each Naira_Amount with the naira sign, comma thousands separators and no space or kobo, and SHALL pass the Epitaph through the PIN_Mask.

### Requirement 13: Bug receipt

**User Story:** As a developer who gets a haunting, I want one click to give me a paste-ready GitHub issue with the receipt, so that I can reproduce and fix the bug.

#### Acceptance Criteria

1. THE Bug_Receipt SHALL be the function `formatBugReceiptMarkdown(haunting, trace)`, which returns a Markdown string built only from the Haunting and the Visit_Trace, and the same string for the same inputs.
2. THE Bug_Receipt SHALL start with a level-2 heading `{kind}: {summary}` taken from the first attached Evidence_Item, and SHALL end with the line `Found by Ghost Callers. No receipt, no haunting.`
3. THE Bug_Receipt SHALL hold the Visit_Trace's `personaId`, `phoneNumber`, `serviceCode` and `seed`, the dial chain, the elapsed session time, the screen text of the first attached Evidence_Item's Anchor_Step, one line `{id} {kind}: {summary}` per attached Evidence_Item, and the Complaint's `text` as a block quote under the heading `Caller's words`.
4. THE Bug_Receipt SHALL write the dial chain as the `serviceCode` followed by each input of the Anchor_Step's Session up to and including the Anchor_Step, in order, joined with ` → `, and SHALL write the elapsed session time as the Anchor_Step's `elapsedSessionMs` in seconds with one decimal place.
5. WHERE an attached Evidence_Item has the kind `double_charge`, THE Bug_Receipt SHALL add a `Ledger proof` section listing each of its Ledger_Debits with `id`, Wire_Amount, `recipientAccount` and `sessionId`.
6. THE Bug_Receipt SHALL place the screen text in a fenced code block whose fence is a run of backticks longer than any backtick run in that text, so that screen text from the service under test can't close the block early.
7. THE Bug_Receipt SHALL pass the screen text, the summaries and the Complaint text through the PIN_Mask, and SHALL write each input equal to the Goal's `pin` fact as `****` in the dial chain.
8. THE Bug_Receipt SHALL copy screen text as received and write ledger amounts as Wire_Amounts, adding `₦` nowhere except where the Complaint text already holds it.

### Requirement 14: CLI arguments

**User Story:** As a developer, I want `ghost-callers haunt <url>` to send one caller to my USSD service from my own machine, so that I can find hauntings before my users do.

#### Acceptance Criteria

1. THE CLI SHALL accept the command `ghost-callers haunt <url> --caller <id> [--seed <n>] [--service-code <code>] [--ledger-url <url>] [--fail-on-haunting] [--out <file.json>]`.
2. THE CLI SHALL require the Callback_URL to be an absolute `http:` or `https:` URL, as decided by the Gateway_Adapter.
3. THE CLI SHALL require `--caller` to equal the `id` of a Persona returned by the Persona_Loader.
4. THE CLI SHALL default `--seed` to 1 and require it to be an integer from 0 to 4294967295 written in decimal digits.
5. THE CLI SHALL default `--service-code` to `*919#` and require the Phone_Config built for the chosen Persona, seed and service code to pass the Phone_Package's `validatePhoneConfig` before any request is sent.
6. WHERE `--ledger-url` is given, THE CLI SHALL require the Ledger_URL to be an absolute `http:` or `https:` URL.
7. IF an option is unknown or lacks its value, a required argument is missing, an extra positional argument is given, the subcommand is not `haunt`, or a value fails criteria 2 to 6, THEN THE CLI SHALL write one fixed error message and the usage line to stderr, send no request and exit with code 2.
8. IF `--caller` matches no Persona `id`, THEN THE CLI SHALL name the available Persona ids in its error message.
9. WHEN the CLI receives `--help` or `-h`, THE CLI SHALL write the usage text to stdout and exit with code 0.

### Requirement 15: CLI run pipeline

**User Story:** As a developer, I want one command to run the visit, measure it, draft the report, apply the guard and save the result, so that I get receipts I can commit and re-score.

#### Acceptance Criteria

1. WHEN the arguments are valid, THE CLI SHALL, in this order, read the LLM config from the Env_Object with the Llm_Config_Reader, load the Personas with the Persona_Loader, create the Gateway_Adapter for the Callback_URL, read the ledger when a Ledger_URL is given, run the Visit_Runner with the Phone_Config from the Phone_Config_Builder, read the ledger again, run the Evidence_Collector, run the Report_Drafter with the Evidence_Items, run the Guard on the Draft_Report's `complaints` and run the Report_Builder.
2. WHEN a `.env` file exists in the working directory, THE CLI SHALL add its variables to the Env_Object for every name the process environment doesn't already set.
3. THE CLI SHALL create the Gateway_Adapter with a timeout of 30000 ms, defined in one place and longer than the default 10000 ms reply deadline, so that a reply slower than the deadline is measured as `slow_reply` instead of failing as a gateway timeout.
4. WHERE a Ledger_URL is given, THE CLI SHALL send a GET request to the Ledger_URL before and after the visit and pass the Evidence_Collector a Ledger_Snapshot holding only the debits of the second response whose `id` is absent from the first.
5. IF a ledger request fails, times out, answers with a status outside 200 to 299, or returns a body without a `debits` list of Ledger_Debits, THEN THE CLI SHALL treat it as a Run_Failure.
6. WHERE no Ledger_URL is given and the Lens lists `double_charge`, THE CLI SHALL write a note to stderr that `double_charge` is not measured in this run, and pass the Report_Builder null for the Ledger_Snapshot.
7. THE CLI SHALL set the Run_Target to the service code, the Callback_URL's origin and path without userinfo, query or fragment, and `mode` equal to the Callback_URL's `mode` query value when that value is `broken` or `fixed`, or null otherwise.
8. WHEN the Run_Report is built, THE CLI SHALL write to stdout the Visit_Outcome, one line per Haunting with its Claimed_Kind, Complaint text and attached `{id} {kind}: {summary}` lines, one line per Whisper with its reason, and the Ending's stamp and rest line, Epitaph or inconclusive line.
9. WHERE `--out` is given, THE CLI SHALL write the Run_Report to that file as JSON with two-space indentation and a trailing newline.

### Requirement 16: CLI exit codes

**User Story:** As a CI pipeline, I want exit codes that separate proven hauntings from broken runs and bad commands, so that a red build means what it says.

#### Acceptance Criteria

1. WHEN the run completes with no Run_Failure, THE CLI SHALL exit with code 0 unless criterion 2 applies.
2. WHERE `--fail-on-haunting` is given, WHEN the run completes with no Run_Failure and the Run_Report holds at least one Haunting, THE CLI SHALL exit with code 3.
3. IF a Usage_Error occurs, including a missing or invalid LLM environment variable reported by the Llm_Config_Reader, THEN THE CLI SHALL write the error code, the field name and a fixed message to stderr and exit with code 2 before sending any request.
4. IF the Persona_Loader fails, a ledger request fails, the Report_Drafter returns an error, the `--out` file can't be written, or the Visit_Outcome is an Inconclusive_Outcome, THEN THE CLI SHALL write the error code and a fixed message to stderr and exit with code 1.
5. WHEN the Visit_Outcome is an Inconclusive_Outcome and the Report_Drafter succeeds, THE CLI SHALL print the Run_Report summary and write the `--out` file before exiting with code 1.
6. THE CLI SHALL let a Run_Failure take precedence over a Haunting, so that exit code 3 always means a completed run with proven hauntings.

### Requirement 17: CLI secrets and requests

**User Story:** As a maintainer of a public repository, I want the CLI to keep credentials and private URLs out of its output and its report, so that a pasted log or a committed run leaks nothing.

#### Acceptance Criteria

1. THE CLI SHALL read LLM credentials only from the Env_Object through the Llm_Config_Reader, and SHALL accept no credential as a command-line argument.
2. THE CLI SHALL build every message it writes to stdout or stderr from fixed text, error codes, field names, Persona ids and Run_Report values, and SHALL never write an API key, the LLM base URL, the LLM model name, a request header, the Callback_URL or the Ledger_URL.
3. THE CLI SHALL send USSD requests only to the Callback_URL, ledger requests only to the Ledger_URL and LLM requests only to the base URL in the Env_Object.
4. THE CLI SHALL export one function that takes the argument list, the Env_Object, `fetch`, a clock, the Persona_Loader, a file writer, stdout and stderr as injected dependencies and returns the exit code, and the `bin` entry SHALL be the only place that passes the real process values.
5. THE CLI_Test_Suite fixtures and the CLI's docs SHALL use only phone numbers from the Synthetic_Range and invented names such as `ADA OKAFOR`.

### Requirement 18: Tests

**User Story:** As a Ghost Callers developer, I want focused offline tests for the core behaviour and one mandatory soundness property, so that the receipts stay trustworthy without a slow or flaky suite.

#### Acceptance Criteria

1. THE Test_Suites SHALL run offline and deterministically under `pnpm test`, with stub LLM clients, injected `fetch` functions, injected clocks and fixed seeds, touching no real LLM, socket or `process.env`.
2. THE Evidence_Test_Suite SHALL check each Evidence_Kind with hand-built Visit_Traces that show the finding and that don't, including the Haunted_Bank's broken-mode balance screen (`over_length`), `Select bank` screen (`no_way_back`), six-screen send-money path at tolerance 4 (`deep_menu`), PIN-before-payee path (`unclear_confirmation`), PIN echo (`pin_exposed`) and two debits after a redial (`double_charge`), and the fixed-mode screens and paths, which produce none of these six kinds.
3. THE Evidence_Test_Suite SHALL check the Lens filter, the id order, deep freezing and determinism with example tests.
4. THE Guard_Test_Suite SHALL check one example per rule row with the exact reasons `cites no measurement`, `cites E12, which was never measured`, `'confusing wording' isn't measurable` and `cites E3 (over_length), which doesn't show no_way_back`, plus one example where an unknown id and a wrong-kind id cited beside a matching id still give a Haunting.
5. THE Guard_Test_Suite SHALL check the Guard Soundness property of Requirement 10.5 with fast-check.
6. THE Report_Test_Suite SHALL check the JSON round trip and offline re-scoring of a Run_Report, each Ending, and the Bug_Receipt's contents, PIN masking and fence length with example tests.
7. THE CLI_Test_Suite SHALL check that usage errors exit with code 2 and, against the Haunted_Bank's app through an injected `fetch` with an injected clock and a scripted LLM, that a broken-mode run with `--fail-on-haunting` exits with code 3, the same run without the flag exits with code 0, and a fixed-mode run with the flag exits with code 0.
8. THE Test_Suites SHALL limit property-based testing to the Guard Soundness property and leave manifest, tsconfig and import-purity checks out of scope.
