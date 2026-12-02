---
inclusion: always
---

# Product: Ghost Callers

Ghost Callers is a QA tool for USSD services: the `*737#`-style menus that basic phones across Africa use for mobile money, banking, airtime and bills. AI callers with real constraints (old handsets, weak 2G, slow reading, Pidgin or Hausa first) dial any Africa's Talking-compatible USSD callback URL, try to finish a task, and report every place they got stuck. A reported failure counts only if a measurement backs it.

- Built from an empty repo for Kiroween 2026, Resurrection category (1990s GSM tech given modern, property-tested, agent-driven QA). MIT licence.
- Audience: developers shipping USSD services in African fintech, telco, health and agriculture, and the end users their bugs hurt.

## Core principle: no receipt, no haunting

- The LLM plays the caller. It reads the screen, picks the next keypress, and writes the report in the caller's voice.
- The simulator measures everything: reply length, timings, menu depth, whether a back option exists, how the session ended, and ledger debits.
- Deterministic code (the guard) decides which complaints are proven **hauntings** and which stay unproven **whispers**. The full rule table is in `guard-principle.md`.

## Domain vocabulary

- **Caller / persona**: a simulated user with a *body* (phone, network, reading and typing speed) and a *lens* (which measurements apply to them). Callers: Mama Ngozi (trader, 2G, slow Pidgin reader), Musa (driver, Hausa-first, drops and redials), Chidi (partially sighted, large-text mode). Tolu (fast, mistypes) is a stretch goal.
- **Evidence kinds**: `over_length`, `slow_reply`, `session_timeout`, `deep_menu`, `no_way_back`, `input_kills_session`, `unclear_confirmation`, `pin_exposed`, `double_charge`, `goal_not_completed`.
- **Haunted Bank `*919#`**: the demo USSD service (balance, send money, airtime). Broken mode has 8 planted bugs; fixed mode has none. A test-only ledger endpoint makes `double_charge` measurable.
- **Exorcised**: a run with 0 proven hauntings.

## Surfaces

- **CLI**: `ghost-callers haunt <url>`. With `--fail-on-haunting` it exits 3 on proven hauntings, 0 otherwise.
- **MCP server** (stdio) with tools `list_callers`, `haunt`, `get_report`, so Kiro's agent can haunt the bank while building it.
- **Web demo**: a brick-phone UI. "Watch Ghost Replay" (default; plays committed eval runs, no login) and "Dial *919# Yourself" (runs the bank's state machine in the browser).
- **Eval harness** with offline re-scoring, a **GitHub Actions** check, and a **Kiro power** package.

## Hard rules

- No real handset brands or other third-party trademarks in the UI, docs or video. Say "brick phone" or "feature phone". Synthesize all audio (ITU-T DTMF tones, 2G blips, flatline, chime) with the Web Audio API; never use samples.
- Synthetic data, secrets and the hosted demo's URL restrictions are covered in `security.md`.
- Personas are respected users. Write their voices without stereotypes or mockery.
- USSD replies must be GSM-7 safe: `NGN 5,000` on the wire, `₦5,000` only in caller thoughts and the UI.

## Priorities when scope is tight

- Cut in this order: Tolu, Kiro Crew, custom agent, airtime menu, live mode on the hosted demo.
- Never cut: the guard, the eval with numbers, property tests, the MCP build-and-haunt loop, the tombstone moment, the hosted replay demo.
