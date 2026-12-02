# Requirements Document

## Introduction

The Haunted Bank is the demo USSD service `*919#` that Ghost Callers haunts. It has a menu of 1. Check balance, 2. Send money and 0. Exit (airtime is out of scope for this spec). It runs in one of two modes. In **broken** mode it contains 8 planted bugs, each mapped to exactly one evidence kind. In **fixed** mode it contains none.

The package `@ghost-callers/haunted-bank` (`apps/haunted-bank`) has two layers:

- A pure, browser-safe **engine** (`handleUssdStep`), exported only through the subpath `@ghost-callers/haunted-bank/engine`, so `apps/web` never bundles Node or Hono code.
- A Hono **HTTP service** that speaks the Africa's Talking callback format and applies the engine's reported server delay with a timer. One running service answers both modes: a `?mode=` query parameter on `POST /ussd` picks the mode per request, so the CLI, the MCP server and the eval can haunt broken and fixed mode without a restart. Each mode keeps its own ledger.

A test-only ledger makes `double_charge` measurable. Property-based tests (Properties 1 to 6) must pass on fixed mode and fail on broken mode. The failures on broken mode are recorded in a committed artifact for the "PBT vs Ghost Callers" discovery matrix. The service builds on the existing `@ghost-callers/protocol` package for reply types, text parsing, screen measurement, config and way-back detection.

## Glossary

- **Bank_Engine**: The pure module exposing `handleUssdStep`. It contains no Node APIs, no Hono, no I/O and no timers.
- **Bank_Service**: The Hono HTTP application that wraps the Bank_Engine and serves the USSD callback and the Test_Routes.
- **Bank_Mode**: `broken` or `fixed`. Selects which behaviour the Bank_Engine applies. The Bank_Service picks the Bank_Mode per request from the Mode_Query, falling back to the Default_Mode.
- **Default_Mode**: The Bank_Mode the Bank_Service reads from `BANK_MODE` at startup and uses for any `/ussd` request without a Mode_Query.
- **Mode_Query**: The optional `mode` query parameter on `POST /ussd` (and on `GET /__test/ledger`). Valid values are `broken` and `fixed`.
- **Step_Input**: The data passed to `handleUssdStep`: Bank_Mode, Bank_Config, `phoneNumber`, `sessionId`, `text`, `nowMs` (the current time supplied by the caller) and a Ledger_State.
- **Step_Result**: The data returned by `handleUssdStep`: a parsed `UssdReply`, `serverDelayMs` (the simulated server think time, not a real wait) and the next Ledger_State.
- **Bank_Config**: Configuration data holding screen limits, `slowDelayMs`, `duplicateWindowMs` and the demo transfer values. Resolved from environment variables only in the Bank_Service.
- **Ledger_State**: Plain data holding synthetic accounts, balances, recorded debits and idempotency records.
- **Ledger_Store**: The interface the Bank_Service uses to hold the current Ledger_State between requests, with an in-memory implementation. The Bank_Service holds one Ledger_Store per Bank_Mode, so the two modes never share balances or debits. The Bank_Engine never calls it.
- **Test_Routes**: `GET /__test/ledger` and `POST /__test/reset`.
- **Production_Mode**: The Bank_Service option `production: true`, set from `NODE_ENV=production`.
- **Synthetic_Msisdn**: A phone number in `+2348000000001` to `+2348000000099`.
- **Planted_Bug**: One of the 8 deliberate defects in broken mode. Each maps to one Evidence_Kind.
- **Evidence_Kind**: One of `over_length`, `deep_menu`, `no_way_back`, `input_kills_session`, `slow_reply`, `unclear_confirmation`, `pin_exposed`, `double_charge`.
- **Send_Flow_Screens**: The count of `CON` screens a caller passes through from choosing "Send money" up to and including the PIN prompt.
- **Way_Back**: A screen offers a Way_Back when `detectWayBack(screenText).offersWayBack` is true (the screen offers `0` or `00`).
- **PBT_Suite**: The fast-check tests for Properties 1 to 6, runnable against either Bank_Mode.
- **PBT_Matrix_Artifact**: The committed JSON file `apps/haunted-bank/results/pbt-broken-mode.json`.

## Requirements

### Requirement 1: Pure engine and subpath export

**User Story:** As the web demo developer, I want the menu state machine to be pure and browser-safe, so that the browser bundle never pulls in Node or Hono.

#### Acceptance Criteria

1. THE Bank_Engine SHALL export `handleUssdStep(input: Step_Input): Step_Result` from the subpath `@ghost-callers/haunted-bank/engine`.
2. THE Bank_Engine SHALL return identical Step_Results for identical Step_Inputs.
3. THE Bank_Engine SHALL import only from its own source folder and from `@ghost-callers/protocol`.
4. THE Bank_Engine SHALL derive the current screen by replaying every input in `text` from the main menu, so that no session state is held outside the Step_Input.
5. WHEN a request carries an empty `text`, THE Bank_Engine SHALL return the main menu as a `CON` reply.
6. THE Bank_Engine SHALL return a Step_Result for every `text` string, including inputs that are empty, non-numeric, longer than 100 characters or contain extra `*` separators, without throwing.

### Requirement 2: Main menu, balance and navigation in fixed mode

**User Story:** As a caller, I want a short menu with a way back on every screen, so that I can find my balance and leave at any point.

#### Acceptance Criteria

1. WHEN the main menu is shown in fixed mode, THE Bank_Engine SHALL offer "1. Check balance", "2. Send money" and "0. Exit".
2. WHEN the caller enters `1` on the main menu in fixed mode, THE Bank_Engine SHALL show the balance of the caller's account in the form `NGN 50,000` together with an "Offers" option and `0. Back`.
3. WHEN the caller enters the "Offers" option on the balance screen in fixed mode, THE Bank_Engine SHALL show the offer text on its own screen with `0. Back`.
4. WHEN the caller enters `0` on a `CON` screen other than the main menu in fixed mode, THE Bank_Engine SHALL return the screen that preceded the current screen.
5. WHEN the caller enters `0` on the main menu, THE Bank_Engine SHALL return an `END` reply.
6. WHILE Bank_Mode is `fixed`, THE Bank_Engine SHALL include a Way_Back on every `CON` reply.
7. IF the caller enters an option that the current screen does not offer in fixed mode, THEN THE Bank_Engine SHALL re-show the current screen with a one-line hint and keep the session open.

### Requirement 3: Send money flow in fixed mode

**User Story:** As a caller, I want to send money in four short steps with a clear confirmation, so that I know exactly what I am paying before I enter my PIN.

#### Acceptance Criteria

1. WHEN the caller enters `2` on the main menu in fixed mode, THE Bank_Engine SHALL ask for the recipient account number.
2. WHEN a valid recipient account number is entered in fixed mode, THE Bank_Engine SHALL ask for the amount in whole naira.
3. WHEN a valid amount is entered in fixed mode, THE Bank_Engine SHALL show the confirmation screen `Send NGN 5,000 to ADA OKAFOR? 1. Yes 2. No` with the entered amount and the recipient's name, plus `0. Back`.
4. WHEN the caller confirms with `1` in fixed mode, THE Bank_Engine SHALL ask for the 4-digit PIN.
5. WHEN a 4-digit PIN is entered in fixed mode, THE Bank_Engine SHALL record the debit in the Ledger_State and return an `END` reply that states the amount and the recipient's name.
6. THE Bank_Engine SHALL make Send_Flow_Screens equal to 4 in fixed mode.
7. IF the recipient account number is not a seeded synthetic account, THEN THE Bank_Engine SHALL re-ask for the account number with the hint "Account not found".
8. IF the amount exceeds the caller's balance, THEN THE Bank_Engine SHALL re-ask for the amount with the hint "Insufficient funds".
9. IF a PIN that is not 4 digits is entered, THEN THE Bank_Engine SHALL re-ask for the PIN with the hint "Enter 4 digits".
10. THE Bank_Engine SHALL accept any 4-digit PIN as valid, because the bank holds synthetic accounts only and stores no PIN.

### Requirement 4: Planted bugs in broken mode

**User Story:** As a QA tool developer, I want exactly eight known defects in broken mode, each tied to one evidence kind, so that Ghost Callers can be scored against ground truth.

#### Acceptance Criteria

1. WHILE Bank_Mode is `broken`, THE Bank_Engine SHALL return a balance screen of 230 to 250 GSM-7 septets that includes marketing text (Planted_Bug `over_length`).
2. WHILE Bank_Mode is `broken`, THE Bank_Engine SHALL make Send_Flow_Screens equal to 6, in the order bank, branch, account type, account, amount, PIN (Planted_Bug `deep_menu`).
3. WHILE Bank_Mode is `broken`, THE Bank_Engine SHALL return the "Select bank" screen with neither `0` nor `00` offered (Planted_Bug `no_way_back`).
4. WHILE Bank_Mode is `broken`, WHEN the caller enters letters on the amount screen, THE Bank_Engine SHALL return an `END` reply (Planted_Bug `input_kills_session`).
5. WHILE Bank_Mode is `broken`, WHEN the caller reaches the PIN step, THE Bank_Engine SHALL report `serverDelayMs` equal to `slowDelayMs` from the Bank_Config (Planted_Bug `slow_reply`).
6. WHILE Bank_Mode is `broken`, THE Bank_Engine SHALL ask for the PIN before any reply shows the recipient's name (Planted_Bug `unclear_confirmation`).
7. WHILE Bank_Mode is `broken`, THE Bank_Engine SHALL include the entered PIN digits in the success reply (Planted_Bug `pin_exposed`).
8. WHILE Bank_Mode is `broken`, WHEN a transfer that was already completed is submitted again in a new session, THE Bank_Engine SHALL record a second debit (Planted_Bug `double_charge`).
9. THE Bank_Engine SHALL expose a list that maps each Planted_Bug to exactly one Evidence_Kind, with 8 entries and no duplicate kind.
10. WHILE Bank_Mode is `broken`, THE Bank_Engine SHALL apply only the Planted_Bug behaviours above, so that all other screens behave as in fixed mode.

### Requirement 5: Fixes in fixed mode

**User Story:** As a QA tool developer, I want fixed mode to remove every planted bug, so that a correct run can be exorcised with zero proven hauntings.

#### Acceptance Criteria

1. WHILE Bank_Mode is `fixed`, THE Bank_Engine SHALL keep the balance screen within the Screen_Limit and move the offer text to the "Offers" sub-menu.
2. WHILE Bank_Mode is `fixed`, THE Bank_Engine SHALL make Send_Flow_Screens equal to 4: recipient, amount, confirm, PIN.
3. WHILE Bank_Mode is `fixed`, THE Bank_Engine SHALL include `0. Back` on every `CON` screen, including recipient entry.
4. WHILE Bank_Mode is `fixed`, WHEN the caller enters letters on the amount screen, THE Bank_Engine SHALL return a `CON` reply with "Enter amount in numbers only".
5. WHILE Bank_Mode is `fixed`, THE Bank_Engine SHALL report `serverDelayMs` of at most 1000 for every step.
6. WHILE Bank_Mode is `fixed`, THE Bank_Engine SHALL show the amount and the recipient's name on the confirmation screen that immediately precedes the PIN prompt.
7. WHILE Bank_Mode is `fixed`, THE Bank_Engine SHALL omit the PIN digits from every reply.
8. WHILE Bank_Mode is `fixed`, WHEN a transfer with the same `phoneNumber`, recipient account and amount as a transfer recorded within `duplicateWindowMs` is confirmed, THE Bank_Engine SHALL return the original outcome and record no second debit.
9. WHILE Bank_Mode is `fixed`, WHEN the main menu is shown for a `phoneNumber` that has a recorded transfer, THE Bank_Engine SHALL show the line `Last transfer: NGN 5,000 to ADA OKAFOR, successful` with the recorded amount and recipient, and the main menu SHALL stay within the Screen_Limit.

### Requirement 6: Ledger, idempotency and seed data

**User Story:** As a measurement author, I want a ledger that holds only synthetic accounts, so that double charges are proven from data and not guessed.

#### Acceptance Criteria

1. THE Bank_Engine SHALL take the Ledger_State as part of the Step_Input and return the next Ledger_State in the Step_Result, so that the Bank_Engine holds no ledger of its own.
2. THE Ledger_State seed SHALL hold only accounts whose phone numbers are Synthetic_Msisdns, whose names are invented, and whose 10-digit account numbers are obviously synthetic (for example `0000000001`).
3. WHEN the PIN step completes a transfer, THE Bank_Engine SHALL add exactly one debit entry carrying `phoneNumber`, recipient account, amount in whole naira and `nowMs` to the next Ledger_State.
4. THE Bank_Engine SHALL add a debit only on the step whose last input is the PIN, so that replaying the same request text without the PIN step adds no debit.
5. THE Ledger_Store SHALL provide `snapshot()`, `apply(next)` and `reset()`, and the Bank_Service SHALL create one in-memory Ledger_Store per Bank_Mode, each seeded from the Ledger_State seed.
6. THE Bank_Engine SHALL show every amount with a thousands separator in the form `NGN 5,000`.

### Requirement 7: Configuration

**User Story:** As an operator, I want limits and timings to be configuration, so that I can tune demos and tests without editing code.

#### Acceptance Criteria

1. THE Bank_Config SHALL take the screen limits from `resolveConfig` in `@ghost-callers/protocol`, so that the bank, the phone and the evidence package share one limit.
2. THE Bank_Config SHALL hold `slowDelayMs` with a default of 11000.
3. THE Bank_Config SHALL hold `duplicateWindowMs` with a positive integer default.
4. WHEN the Bank_Service starts, THE Bank_Service SHALL read `BANK_MODE` as the Default_Mode (default `fixed`), together with `SLOW_DELAY_MS`, `PORT` and `NODE_ENV`, from environment variables.
5. IF an environment value is not a valid value for its field, THEN THE Bank_Service SHALL fail at startup with an error message that names the field and omits the supplied value.
6. THE package SHALL include a `.env.example` file that lists `BANK_MODE`, `SLOW_DELAY_MS` and `PORT` with empty values.
7. THE Bank_Engine SHALL receive the Bank_Config as data in the Step_Input and read no environment variable.

### Requirement 8: HTTP service

**User Story:** As a Ghost Callers simulator, I want the bank to answer the Africa's Talking callback format, so that any compatible client can dial it.

#### Acceptance Criteria

1. WHEN a form POST with `sessionId`, `serviceCode`, `phoneNumber`, `networkCode` and `text` arrives at `/ussd`, THE Bank_Service SHALL call `handleUssdStep` and reply with the formatted `CON` or `END` body.
2. THE Bank_Service SHALL set the response `Content-Type` to `text/plain` and use HTTP status 200 for every USSD reply.
3. WHEN the Step_Result carries `serverDelayMs` greater than 0, THE Bank_Service SHALL wait that many milliseconds before sending the reply.
4. IF the request body is missing a field or `phoneNumber` is not a Synthetic_Msisdn, THEN THE Bank_Service SHALL reply with status 200 and an `END` body that states the request is invalid.
5. THE Bank_Service SHALL apply the next Ledger_State to the Ledger_Store of the request's Bank_Mode before the next request, so that debits persist across sessions.
6. THE Bank_Service SHALL log no request header and no environment value.
7. WHEN a `/ussd` request carries a Mode_Query of `broken` or `fixed`, THE Bank_Service SHALL call `handleUssdStep` with that Bank_Mode.
8. WHEN a `/ussd` request carries no Mode_Query, THE Bank_Service SHALL call `handleUssdStep` with the Default_Mode.
9. IF a `/ussd` request carries a Mode_Query whose value is neither `broken` nor `fixed`, THEN THE Bank_Service SHALL reply with status 200 and an `END` body that states the mode is invalid and omits the supplied value, and SHALL leave both Ledger_Stores unchanged.
10. WHEN `handleUssdStep` is called for a request, THE Bank_Service SHALL pass the Ledger_State from the Ledger_Store of the request's Bank_Mode, so that broken-mode debits leave fixed-mode balances unchanged and fixed-mode debits leave broken-mode balances unchanged.

### Requirement 9: Test routes and production gate

**User Story:** As a security reviewer, I want the ledger endpoints to be absent in production, so that no ledger data can leak from a deployed bank.

#### Acceptance Criteria

1. WHILE Production_Mode is off, WHEN `GET /__test/ledger` is requested without a Mode_Query, THE Bank_Service SHALL return a JSON object with the keys `broken` and `fixed`, each holding the current Ledger_State of that Bank_Mode's Ledger_Store.
2. WHILE Production_Mode is off, WHEN `POST /__test/reset` is requested, THE Bank_Service SHALL reset the Ledger_Stores of both Bank_Modes to the seed and return status 200.
3. WHILE Production_Mode is on, THE Bank_Service SHALL return status 404 for `GET /__test/ledger` and `POST /__test/reset`, regardless of any other option or environment value.
4. THE Bank_Service SHALL register the Test_Routes only when Production_Mode is off.
5. WHILE Production_Mode is off, WHEN `GET /__test/ledger` is requested with a Mode_Query of `broken` or `fixed`, THE Bank_Service SHALL return only the current Ledger_State of that Bank_Mode's Ledger_Store as JSON.
6. WHILE Production_Mode is off, IF `GET /__test/ledger` is requested with a Mode_Query whose value is neither `broken` nor `fixed`, THEN THE Bank_Service SHALL return status 400 with an error message that names the `mode` parameter and omits the supplied value.

### Requirement 10: GSM-7 safe, synthetic replies

**User Story:** As a protocol tester, I want every reply to be GSM-7 safe, so that length is measured in septets and never silently halved by UCS-2.

#### Acceptance Criteria

1. THE Bank_Engine SHALL return only replies whose `measureReply` encoding is `gsm7`, in both Bank_Modes.
2. THE Bank_Engine SHALL write amounts as `NGN 5,000` and use plain `'` and `-` in every reply.
3. THE Bank_Engine SHALL show only invented names and Synthetic_Msisdns in replies.

### Requirement 11: Property 1, fixed-mode screens fit the limit

**User Story:** As a developer, I want every fixed-mode screen to fit the limit, so that no caller sees a truncated reply.

#### Acceptance Criteria

1. FOR ALL reachable input sequences in fixed mode, every `CON` and `END` reply SHALL be `gsm7` and its length SHALL be at most the configured `gsm7Septets` limit.

### Requirement 12: Property 2, fixed-mode screens offer a way back

**User Story:** As a developer, I want every fixed-mode `CON` screen to offer a way back, so that no caller is trapped.

#### Acceptance Criteria

1. FOR ALL reachable `CON` screens in fixed mode, the screen SHALL offer a Way_Back.
2. FOR ALL reachable `CON` screens in fixed mode, WHEN `0` is appended to the inputs, THE Bank_Engine SHALL return a valid `CON` or `END` reply.

### Requirement 13: Property 3, valid replies, no errors, fast

**User Story:** As a developer, I want every input sequence to produce a valid reply quickly, so that callers never meet a server error.

#### Acceptance Criteria

1. FOR ALL input sequences of arbitrary strings in fixed mode, THE Bank_Engine SHALL return a reply that `parseReply` accepts as `CON` or `END`, without throwing.
2. FOR ALL input sequences in fixed mode, the Step_Result `serverDelayMs` SHALL be at most 2000.
3. WHEN a request with a random input sequence is made to the Bank_Service at `POST /ussd?mode=fixed`, THE Bank_Service SHALL reply with status 200 and a body accepted by `validateResponse` from `@ghost-callers/protocol`.

### Requirement 14: Property 4, amount and recipient before the PIN

**User Story:** As a caller, I want to see the amount and the recipient before I enter my PIN, so that I can stop a wrong transfer.

#### Acceptance Criteria

1. FOR ALL transfers in fixed mode that reach the PIN prompt, the reply immediately before the PIN prompt SHALL contain the formatted amount and the recipient's name.

### Requirement 15: Property 5, one debit per transfer

**User Story:** As an account holder, I want a retried transfer to be charged once, so that a dropped session never costs me twice.

#### Acceptance Criteria

1. FOR ALL transfers in fixed mode that are completed and then repeated in any number of new sessions within `duplicateWindowMs`, the Ledger_State SHALL hold at most one debit for that transfer.
2. FOR ALL transfers in fixed mode, the balance after the repeats SHALL equal the starting balance minus the transfer amount.

### Requirement 16: Property 6, PIN never echoed

**User Story:** As an account holder, I want my PIN to stay private, so that nobody can read it from the screen.

#### Acceptance Criteria

1. FOR ALL pairs of distinct 4-digit PINs applied to otherwise identical transfers in fixed mode (same Bank_Mode, Bank_Config, `phoneNumber`, recipient account, amount, `nowMs` and Ledger_State), every reply in the session, including the reply to the PIN step, SHALL be identical for both PINs (PIN non-interference).
2. FOR ALL 4-digit PINs and transfers in fixed mode where the PIN does not occur as a substring of the formatted amount, the formatted balance, or the caller or recipient account numbers shown in the session, no reply in the session SHALL contain the PIN as a substring.

### Requirement 17: Properties 1 to 6 fail on broken mode, recorded for the matrix

**User Story:** As the author of the write-up, I want proof that the property tests catch the planted bugs they should, so that the PBT vs Ghost Callers matrix is backed by data.

#### Acceptance Criteria

1. THE PBT_Suite SHALL run each of Properties 1 to 6 against both Bank_Modes using the same property code and a fixed seed.
2. THE PBT_Suite SHALL pass every property on fixed mode.
3. THE PBT_Suite SHALL find a counterexample for every property on broken mode, and one test per property SHALL assert that failure.
4. WHEN the matrix script runs, THE PBT_Suite SHALL write the PBT_Matrix_Artifact with, for each property: its number, its mapped Evidence_Kind, the fixed-mode result, the broken-mode result, the seed, the run count and a shrunk counterexample summary of at most 200 characters.
5. THE PBT_Matrix_Artifact SHALL include `failingPropertyCount` (the number of properties that failed on broken mode) and `notCaughtByPbt` (the Evidence_Kinds with no failing property).
6. THE PBT_Matrix_Artifact SHALL hold only Synthetic_Msisdns, invented names and generated PINs, and no secret.
7. IF the failing results in the committed PBT_Matrix_Artifact differ from a fresh run, THEN a test SHALL fail and name the property that differs.
8. THE PBT_Suite SHALL use no network and no LLM, and SHALL run offline and deterministically under `pnpm vitest run apps/haunted-bank`.
9. THE PBT_Suite SHALL run both Property 6 sub-checks (Requirement 16.1 non-interference and Requirement 16.2 substring check) on broken mode, where the echoed PIN makes each sub-check find a counterexample.
10. THE PBT_Matrix_Artifact SHALL hold one entry for Property 6, and THE PBT_Suite SHALL record Property 6 as failed on broken mode when either sub-check finds a counterexample.
