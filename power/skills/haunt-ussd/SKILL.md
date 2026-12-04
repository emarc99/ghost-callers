---
name: haunt-ussd
description: Test a USSD service (Africa's Talking-style CON/END callback) with Ghost Callers. Use when building or changing a USSD menu, when a user asks to QA, haunt or stress a *123#-style service, or when fixing a USSD bug. Runs simulated feature-phone callers, separates proven hauntings (each with a measurement receipt) from unproven whispers, and turns each proven receipt into a Bugfix Spec.
license: MIT
compatibility: Needs the ghost_callers MCP server from this plugin (Node 22.12+ or 24+, built with pnpm build) and any chat-completions-compatible LLM endpoint set through GHOST_LLM_BASE_URL and GHOST_LLM_MODEL.
---

# Haunt a USSD service

Ghost Callers sends AI callers, each with a simulated feature phone, to dial your USSD callback URL and finish a task. The LLM plays the caller. A simulator measures what happened: reply length, reply time, menu depth, whether a way back exists, how the session ended, and ledger debits. Deterministic code then decides which complaints are proven.

## The rule: no receipt, no haunting

Every complaint a caller makes is either:

- a **haunting**: it cites at least one measurement of the kind it claims. The result carries that measurement as its receipt (evidence id, kind, summary).
- a **whisper**: it cites nothing measured, cites an id that was never measured, is about something the simulator cannot measure (wording, tone, taste), or cites measurements of a different kind. Each whisper carries the reason it was demoted.

Act on hauntings. Treat whispers as hints to look at, never as bugs to fix. Never ask the caller to "try again until it finds something", and never edit the evidence or the verdict by hand. The LLM cannot add proof, so a clean run means the callers found nothing they could measure, not that the service is perfect.

## The Build-and-Haunt loop

1. **Build or change** the USSD handler. Run it locally so it answers `POST` form requests with `CON ...` or `END ...` as `text/plain`.
2. **List the callers.** Call `list_callers`. Pick the caller whose body and lens fit the change (table below). Their goal is fixed data, for example sending money to a synthetic recipient.
3. **Haunt.** Call `haunt` with `caller`, `url` (your callback URL) and, if your service has a test ledger endpoint, `ledgerUrl` so double debits can be measured. Pass the same `seed` every time you compare runs. The seed fixes the simulated network, not the LLM, so expect some run-to-run variation in what the caller says. Run one haunt at a time: a second call while one is running returns `haunt_busy`. Set `save: true` to keep the report in `temp/runs/latest.json`.
4. **Read the result.** `hauntings` is the count of proven findings, `hauntingDetails` holds each one with its receipt, `whisperDetails` holds the unproven ones with reasons, and `outcome` says whether the caller reached the goal. Call `get_report` for the full run (every screen, key and measurement).
5. **Fix the code** for each proven haunting. Use the receipt's measurement, not the caller's wording, to decide what is wrong.
6. **Re-haunt** with the same caller and seed. The evidence kind you fixed should be gone. When a run shows 0 proven hauntings the service is **exorcised** for that caller.
7. **Widen.** Repeat with a second caller. Each caller measures a different set of kinds, so a clean run for one is not a clean run for all.

## Open a Bugfix Spec for each proven receipt

For every proven haunting, create a Kiro **Bugfix Spec** (a new spec of type Bugfix) before changing the code:

- **Current behavior (defect):** quote the receipt: caller, seed, evidence id, kind and summary, plus the screen text from `get_report`.
- **Expected behavior (correct):** state the measured property that must hold, for example "every screen is at most 182 GSM-7 septets".
- **Unchanged behavior (regression prevention):** list what must keep working, including the goal the caller completes and the other evidence kinds that are currently clean.
- **Verification:** re-run the same caller and seed. Add a property test for the rule where you can, so the fix does not depend on an LLM run.

Do not open a spec for a whisper. If a whisper keeps appearing, look for a missing measurement in the simulator, never loosen the guard.

## The 182-septet rule (GSM-7)

A USSD screen is a GSM 7-bit packed payload with a ceiling of **182 characters** (GSM 03.38 / 3GPP TS 23.038 for the alphabet and packing, TS 23.090 for USSD). Count septets, not `string.length`:

- Characters in the extension table (`{ } [ ] ~ \ | ^ €`) cost 2 septets each.
- Count the text the handset shows, after the `CON ` or `END ` prefix.
- One character outside GSM-7 switches the whole message to UCS-2, which roughly halves capacity (about 80 characters). Typical culprits are `₦`, curly quotes, `…`, en or em dashes and emoji. Write `NGN 5,000`, plain `'` and `-`.

Other limits the simulator uses by default: a 10 s reply deadline (from the Africa's Talking documentation) and a 180 s session lifetime. The 180 s lifetime is an assumption, not a documented fact, and it is configurable per caller.

## Choosing a caller

| Caller | Body | Measures |
|---|---|---|
| `mama-ngozi` | Trader, weak 2G, slow reader, Pidgin first | over_length, no_way_back, slow_reply, unclear_confirmation, pin_exposed, session_timeout, deep_menu, goal_not_completed |
| `musa` | Driver, rural 2G, drops and redials, Hausa first | double_charge, deep_menu, no_way_back, slow_reply, unclear_confirmation, pin_exposed, session_timeout, goal_not_completed |
| `chidi` | Partially sighted, 3G, large-text mode | over_length, unclear_confirmation, pin_exposed, goal_not_completed |

Use `musa` and a `ledgerUrl` for anything that moves money, because only a redial exposes a double debit. Use `chidi` for a fast, low-noise check of screen length and the confirmation screen.

## What each evidence kind asks of you

| Kind | Typical fix |
|---|---|
| `over_length` | Shorten the screen or split it. Re-count septets. |
| `slow_reply` | Find the slow call in the handler. Cache, or answer first and finish the work later. |
| `session_timeout` | Shorten the path to the goal. |
| `deep_menu` | Flatten the menu, or let the caller type a shortcut. |
| `no_way_back` | Offer `0` (or `00`) to go back on every `CON` screen. |
| `input_kills_session` | Make an unexpected key re-show the screen with a hint instead of ending with `END`. |
| `unclear_confirmation` | Show the amount and the payee on the screen just before the PIN prompt. |
| `pin_exposed` | Never echo the PIN, or anything derived from it, in a reply. |
| `double_charge` | Make the transfer idempotent: one key per transfer, so a redial cannot debit twice. |
| `goal_not_completed` | Read the trace in `get_report` to find the screen where the caller gave up. |

## Setup notes

- The MCP server reads `GHOST_LLM_BASE_URL` and `GHOST_LLM_MODEL` (required) and `GHOST_LLM_API_KEY` and `GHOST_LLM_TIMEOUT_MS` (optional) from the process environment or the repo-root `.env`. Never paste a key into a spec, a test or a report. A small local model works, but give it a longer `GHOST_LLM_TIMEOUT_MS` on a CPU.
- `list_callers` and `get_report` only read data. `haunt` dials the URL you give it, so keep it on the approval prompt and only point it at services you own or are allowed to test.
- Use synthetic data only: phone numbers from `+2348000000001` to `+2348000000099`, invented names, and no real PINs or account numbers.
- No MCP client? The CLI does the same job: `ghost-callers haunt <url> --caller <id> --seed <n> --ledger-url <url> --fail-on-haunting --out run.json`. With `--fail-on-haunting` it exits 3 on proven hauntings, 0 on none and 1 when no verdict was reached.
