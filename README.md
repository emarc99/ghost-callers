# Ghost Callers

**AI callers on simulated feature phones dial your USSD service, try to get something done, and report every place they got stuck. A complaint counts only if a measurement backs it.**

**Live demo: https://ghost-callers-ruddy.vercel.app** (no login, no key, runs in your browser)

> *"Silicon Valley buried USSD in 2005. Hundreds of millions still bank on it every day—with zero modern QA."*

Built from an empty repo for Kiroween 2026, Resurrection category: a 1990s GSM technology, given property-tested, agent-driven QA. MIT licence.

---

## Why this exists

USSD is the `*737#`-style menu on a basic phone. It needs no app, no data plan and no smartphone, which is why mobile money, banking, airtime, bills, health and farming services across Africa still run on it.

- GSMA's *State of the Industry Report on Mobile Money 2026* (data for 2025): more than **2.3 billion registered accounts** and more than **$2 trillion** moved through mobile money in 2025. In the same report, **593 million** accounts were active in the past 30 days. ([GSMA press release](https://www.gsma.com/newsroom/press-release/mobile-money-accounted-for-2-trillion-in-transactions-in-2025-doubling-since-2021-as-active-accounts-continue-to-grow), [report page](https://www.gsma.com/sotir/))
- Sub-Saharan Africa holds about **1.2 billion** of those accounts and about **$1.4 trillion** of that value, roughly two-thirds of the global total. (Same GSMA report.)
- GSMA counts mobile money, not USSD sessions. It does not say how much of this runs over USSD menus, so read these numbers as the size of the stakes, not as a USSD usage count.

A USSD menu is hostile ground for a developer:

- **182 characters per screen.** A USSD string is GSM 7-bit packed text with a ceiling of 182 septets (GSM 03.38 / 3GPP TS 23.038 for the alphabet and packing, [3GPP TS 23.090](https://www.3gpp.org/DynaReport/23090.htm) for USSD). Characters like `{ } [ ] ~ \ | ^ €` cost 2. One `₦` or curly quote switches the whole message to UCS-2 and roughly halves the room.
- **10 seconds to answer.** Africa's Talking gives your callback URL 10 seconds to reply with `CON` or `END`. ([Africa's Talking USSD docs](https://developers.africastalking.com/docs/ussd/overview))
- **A session that dies.** Africa's Talking's help centre gives 180 seconds per session for Kenyan operators ([source](https://help.africastalking.com/en/articles/1284071-what-is-the-duration-of-a-ussd-session-for-kenyan-telcos)). Slow readers on weak 2G run out of it.

Most USSD services are tested by a developer pressing keys on a good connection. Ghost Callers tests them as the people who actually use them.

---

## How it works

1. A **caller** has a *body* (phone, network, reading speed, typing speed, drop rate) and a *lens* (which measurements apply to them).
2. The LLM plays the caller. It reads the screen, picks the next key, and writes the report in the caller's voice.
3. The **simulator** measures everything: reply length, reply time, menu depth, whether a way back exists, how the session ended, and ledger debits.
4. The **guard**, plain deterministic code, decides which complaints are proven.

### No receipt, no haunting

The model testifies. Code keeps the receipts. The first row that matches decides the verdict:

| # | When the complaint... | Verdict |
|---|---|---|
| 1 | cites no evidence id | whisper: `cites no measurement` |
| 2 | cites only ids that were never measured in this run | whisper |
| 3 | is about something the simulator can't measure (wording, tone, layout taste) | whisper |
| 4 | cites measured ids, but none of the kind it claims | whisper |
| 5 | cites at least one measured id of the kind it claims | **haunting**, with the measurement attached |

The guard makes no LLM call and uses no network, clock or randomness. A property test checks that a complaint is a haunting if and only if it cites an existing evidence id of a matching kind. Whispers are shown greyed out with their reason, never silently dropped. A run with zero proven hauntings is **exorcised**.

### The callers

| Caller | Who | Network | Notes |
|---|---|---|---|
| **Mama Ngozi** | Trader who runs a stall in a busy market | 2G, weak | Slow reader, Nigerian Pidgin first |
| **Musa** | Driver on long routes between cities | 2G, rural | Hausa first, drops and redials |
| **Chidi** | Retired teacher, partially sighted | 3G, urban | Large-text mode, careful formal English |

A caller is a JSON file in `packages/callers/personas/`. A new caller is a new data file, not new engine code. Callers are written as capable adults let down by bad software. The menu is the joke, never the caller.

### Evidence kinds

`over_length`, `slow_reply`, `session_timeout`, `deep_menu`, `no_way_back`, `input_kills_session`, `unclear_confirmation`, `pin_exposed`, `double_charge`, `goal_not_completed`.

### The Haunted Bank `*919#`

The demo service: balance, send money, airtime. **Broken mode has 8 planted bugs, one per evidence kind. Fixed mode has none.** A test-only ledger endpoint makes `double_charge` measurable instead of guessed. The ledger route does not exist in production mode (a test asserts the 404).

---

## Quickstart

You need Node `^22.12.0 || >=24.0.0` and pnpm `10.34.5`.

```bash
pnpm install
pnpm build && pnpm test
pnpm --filter @ghost-callers/web dev
```

Open the local URL Vite prints. The web demo needs no LLM key:

- **Watch Ghost Replay** (default) plays committed eval runs on a brick-phone UI. All sound (DTMF tones, 2G blips, the tombstone flatline, the exorcised chime) is synthesised with the Web Audio API.
- **Dial \*919# Yourself** runs the Haunted Bank's state machine in your browser.

`pnpm test` runs 1,504 tests, including fast-check property tests for the protocol, the phone, the guard and the bank.

---

## Haunt your own Africa's Talking USSD URL

Ghost Callers speaks the Africa's Talking callback format. It sends a form `POST` with `sessionId`, `serviceCode`, `phoneNumber`, `networkCode` and `text` (every input so far joined with `*`), and expects a `text/plain` reply that starts with `CON ` or `END `. Any compatible callback URL works.

All three ways below need an LLM endpoint that speaks the chat-completions API. Put the settings in a repo-root `.env` (gitignored; names in `eval/.env.example`):

```bash
GHOST_LLM_BASE_URL=
GHOST_LLM_MODEL=
GHOST_LLM_API_KEY=      # optional for a local model
GHOST_LLM_TIMEOUT_MS=   # optional; raise it for a model running on CPU
```

Use only synthetic data. Phone numbers must come from `+2348000000001` to `+2348000000099`.

### 1. The CLI

Run from the repo root after `pnpm build`:

```bash
node apps/cli/dist/bin.js haunt https://your-service.example/ussd \
  --caller musa --seed 2 --service-code "*123#" \
  --ledger-url https://your-service.example/test/ledger \
  --fail-on-haunting --out run.json
```

`--ledger-url` is optional and lets `double_charge` be measured. `--seed` fixes the simulated network, so the same seed gives you the same network on every run. Exit codes: `3` proven hauntings (with `--fail-on-haunting`), `0` none, `1` no verdict, `2` bad usage.

### 2. Kiro, through MCP

`.kiro/settings/mcp.json` already registers the `ghost_callers` stdio server (`list_callers`, `haunt`, `get_report`). After `pnpm build`, ask Kiro to haunt your URL. Kiro changes the code, haunts it, reads the receipts, fixes what they prove and haunts again. The skill in `power/skills/haunt-ussd/` teaches that loop to any Kiro user. `haunt` runs one visit at a time.

### 3. CI

`.github/workflows/haunt.yml` is a working example, and it needs no secrets:

- **verify**: typecheck, build, test, then re-score the committed eval runs offline.
- **live-haunt**: starts a small local model and the Haunted Bank on the runner, then haunts the broken bank (must exit `3`) and the fixed bank (must exit `0`) as Chidi on seed 2. An inconclusive run (exit `1`) is retried up to 3 times. The step summary shows each receipt with PINs masked.

To gate your own service, point the haunt step at your URL and keep `--fail-on-haunting`.

### Load Your Own run.json

The hosted demo never dials a URL you type, so it cannot be used to probe other servers. Bring the run to the demo instead: create `run.json` with `--out`, open the live demo, go to **Watch Ghost Replay** and use **Load Your Own run.json**. The file is read in your browser with `FileReader`. It must be under 1 MiB and have the shape of a run, and the viewer rejects any non-synthetic Nigerian phone number.

---

## Results

### Offline eval: `pnpm eval:score`

Twelve live runs are committed as raw JSON under `eval/runs/` (3 callers, 2 seeds each, broken and fixed bank). The scorer re-runs the same guard on the model's raw complaints, offline, using only what the run files store.

**12/12 reproduced offline. 7/8 planted bugs proved. 7 false alarms → 0 with the guard.**

| | Model alone (raw complaints) | With guard (proven hauntings) |
|---|---|---|
| Planted bugs found on the broken bank (of 8) | 7 | 7 |
| False alarms on the fixed bank (6 runs) | 7 | **0** |
| Whispers demoted | no guard | 10 |

A false alarm is any complaint the model alone makes on the fixed bank, or any proven haunting there. The fixed bank has no bugs, so every one of them is wrong. The guard demoted 10 whispers in total (3 on broken runs, 7 on fixed runs). All 10 were rule 1, a complaint that cited no measurement.

On the broken bank: 6 runs, 26 proven hauntings, 5 of 6 transfers completed. On the fixed bank: 6 of 6 transfers completed.

### Property tests vs Ghost Callers

Six fast-check properties run against the Haunted Bank (seed 919, 100 runs each). Each one passes on the fixed bank and fails on the broken bank. The table puts them next to what the callers proved.

| Planted bug | Property tests | Ghost Callers (guard-proven) |
|---|---|---|
| `over_length` | caught | proved |
| `deep_menu` | **not caught** | proved |
| `no_way_back` | caught | proved |
| `input_kills_session` | not caught | not proved |
| `slow_reply` | caught | proved |
| `unclear_confirmation` | caught | proved |
| `pin_exposed` | caught | proved |
| `double_charge` | caught | proved |
| **Total** | **6 of 8** | **7 of 8** |

The properties generate inputs against the bank's own code. They catch what a developer can state as a rule ahead of time. `deep_menu` is the gap: how deep is too deep depends on who is calling (each caller has a menu-depth tolerance), and only a caller with that tolerance can complain about it. A drift test in `pnpm test` fails if the committed matrix (`apps/haunted-bank/results/pbt-broken-mode.json`) stops matching a fresh run.

Property tests and Ghost Callers answer different questions. Use both.

---

## How Kiro was used

Kiro was the build environment, and the `.kiro/` folder is committed so you can read it.

- **9 scoped steering docs.** `product`, `guard-principle`, `security`, `structure` and `tech` are always on. `ussd-protocol`, `persona-voice` and `demo-design` load only when you edit matching files. `nigerian-context` loads when relevant. `persona-voice.md` holds a **live file reference** to `packages/callers/src/schema.ts`, so the persona schema Kiro sees is always the current code.
- **10 specs.** Five requirements-first feature specs (`ussd-protocol`, `simulated-phone`, `haunted-bank`, `evidence-and-guard`, `mcp-server`), two **Design-First** feature specs (`caller-engine`, `brick-phone-ui`), two quick specs (`ci-haunting`, `web-polish`), and one real **Bugfix Spec**, `caller-branch-loop`. Requirements are written in EARS style.
- **The Bugfix Spec came from the build-and-haunt loop.** On the first live haunt through MCP, Mama Ngozi hit the bank and branch screens, knew neither, and looped `1 → 0 → 2 → 0 → 3 → 0` for about 100 seconds until the session dropped. Later bugs were never reached. The spec documents the defect, the expected behaviour and what must not change, and the fix is one fixed rule in the decision prompt.
- **6 v1 hooks.** `no-real-numbers` (`PreToolUse`) runs `scripts/check-no-secrets.mjs` before every write and **blocks with exit code 2** if the write holds a non-synthetic Nigerian phone number or an API key. `journal-on-task-done` (`PostTaskExec`) appends a timestamped line to `docs/TASK_LOG.md` after each spec task. Three `PostFileSave` hooks re-run the bank's tests, validate persona files, and remind the agent to update the guard when `kinds.ts` changes. A `Stop` hook runs the smoke tests (guard and evidence kinds).
- **A stdio MCP server** (`apps/mcp-server`) so Kiro's agent can haunt the bank while it builds it.
- **A Kiro Power** in `power/`, built to Agent Plugins 1.0.0: `plugin.json`, `mcp.json` and the `haunt-ussd` skill.
- **A custom agent**, `ghost-director` (`.kiro/agents/ghost-director.json`). It loads the steering docs and `eval/summary.json`, asks before every `haunt`, and is told never to loosen the guard or edit evidence.

The dated log of what worked, what surprised me, and spec versus prompting is in [`docs/KIRO_JOURNAL.md`](docs/KIRO_JOURNAL.md).

---

## Repo map

| Path | What it is |
|---|---|
| `packages/protocol` | USSD request and reply types, `CON`/`END` format, `text` parsing, GSM-7 counting |
| `packages/phone` | The simulated phone: network, timing, screen, keypad |
| `packages/callers` | Personas, the observe, decide, act loop, the LLM client |
| `packages/evidence` | Measurements turned into evidence ids |
| `packages/guard` | Haunting or whisper |
| `packages/report` | Report model and epitaphs |
| `apps/haunted-bank` | The `*919#` demo service, broken and fixed |
| `apps/cli`, `apps/mcp-server`, `apps/web` | The three surfaces |
| `eval/` | Live runner, offline scorer, committed raw runs |
| `power/` | The Kiro Power |

---

## Honest limitations

- **The 180 s session lifetime is an assumption.** The default comes from the Africa's Talking help-centre figure for Kenyan operators, and it is applied to the Nigerian callers without confirmation. It is configurable per caller. No committed run came near it, so `session_timeout` has never been measured in the eval.
- **Only a reply deadline and a total lifetime are modelled.** There is no separate idle timeout between keypresses. The help centre mentions one (30 seconds for Kenyan operators).
- **`input_kills_session` is unreached.** It is the one planted bug no run proves. The bank ends the session when letters are typed into the amount, and the three callers press only `0` to `9` and `#`, so that input never happens. It needs a caller that mistypes, which is Tolu, the stretch caller that is not built yet.
- **`double_charge` is rare.** It needs a drop followed by a redial. One of the six broken runs proved it.
- **The eval is small.** Twelve runs, three callers, two seeds each. The seed fixes the simulated network, not the LLM, so two runs with the same seed can differ in what the caller says. Treat 7/8 and 7 → 0 as measured on this set, not as rates.
- **Rules 2, 3 and 4 never fired in the committed runs.** All 10 whispers there are rule 1. Those rules are covered by the guard's property test, not by the eval.
- **Hausa, Igbo and Yoruba lines need native review.** Musa's Hausa-first lines were written from reference phrases and have not been reviewed by a native Hausa speaker. Treat them as a draft.
- **CI uses a small model on CPU.** It can fail to produce a usable decision, which is why the haunt steps retry inconclusive runs (up to 3 attempts) and never count them as a pass.
- **The Power runs from a built clone.** Its `mcp.json` points at `apps/mcp-server/dist/index.js` next to `power/`, so run `pnpm build` first. The portable Agent Plugins format has no `autoApprove` field, so a client may ask before each tool call. This repo's own `.kiro/settings/mcp.json` pre-approves `list_callers` and `get_report`.
- **Wording and layout taste stay whispers on purpose.** The simulator can't measure them, so the guard won't prove them.

---

## Security

Every file here is public, so all data is synthetic: phone numbers in `+2348000000001` to `+2348000000099`, invented names, no real PINs or account numbers. API keys come from environment variables only. The hosted demo talks only to the built-in bank and never takes a URL from a request. Arbitrary URLs are allowed only in the CLI, CI and MCP server, which run on your own machine.

---

## Credit

Inspired by my earlier project Ghost Visitors (https://github.com/emarc99/ghost-visitors), which sends AI personas through websites. Ghost Callers is a new project built from an empty repo for Kiroween 2026, for USSD instead of the web.

## Licence

MIT. See [`LICENSE`](LICENSE).
