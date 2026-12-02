# Ghost Callers: build plan (Kiroween 2026)

> AI callers on simulated feature phones dial your USSD service, try to get something done, and haunt it with proof of every place they got stuck.

Use this as the reference while building. The real specs live in `.kiro/specs/` inside the repo; this file holds the decisions, scope and checklists around them.

---

## 1. The essentials

| | |
|---|---|
| Hackathon | Kiroween 2026 (https://kiroween.devpost.com) |
| Deadline | **Fri Dec 4, 2026, 2:00pm PT** (11:00pm in Nigeria) |
| Category | **Resurrection** (fallback: Skeleton Crew, see section 13) |
| Bonus prizes to enter | Bonus Blog Prize, Social Blitz Prize, Best Demo (automatic). Best Kiro Crew App only if Crew is used for real (section 8.7) |
| Must build with | Kiro (IDE first; Crew optional). The `.kiro/` folder must be committed and **never** added to `.gitignore` |
| New-project rule | Repo created from empty, after Oct 30. Credit Ghost Visitors as the inspiration (section 15) |
| Credits | 4,000 Kiro credits: redeem by Dec 4, they expire Dec 31. Use the Auto model for routine work to save them |
| Live build session | Nov 11, 10:00am PT (6:00pm in Nigeria). It covers specs; take notes for the write-up |

### Judging (all five count equally on the page; plan for each)

1. **Potential impact:** real problem, real audience, would someone use it?
2. **Technological implementation:** how deeply and variously Kiro was used. This is where most entries are weak, so it's where we win.
3. **Design:** a complete, polished product, not a proof of concept.
4. **Innovation:** a new concept, or unusual technologies combined.
5. **Presentation:** a video that shows it working end to end, under 3 minutes, memorable.

---

## 2. The problem and the pitch

**USSD** is the `*737#`-style menu system on basic phones. It's 1990s GSM technology that the West treats as dead, but across Africa it's still a main channel for mobile money, banking, airtime and utility payments. It works on any phone with no data plan. *(For the README, cite a current source such as GSMA's State of the Industry report on mobile money. Don't quote numbers from memory.)*

USSD is also notoriously painful, in ways developers rarely see:

- Replies longer than the screen limit are cut off mid-sentence.
- Sessions die if the user reads or types too slowly, or the server takes too long. Africa's Talking expects a reply within **10 seconds**.
- Menus nest five deep with no "0. Back".
- One wrong digit ends the session and you start again.
- A dropped network in the middle of a transfer leaves you unsure whether the money moved, so you redial and pay twice.

Developers test by hand on a simulator, typing digits themselves. **Nobody tests it the way a market trader on a weak network actually uses it.**

**Pitch (one line):** *"USSD is dead in Silicon Valley and alive in Lagos. Ghost Callers sends AI callers with real constraints (old phones, weak networks, slow reading, other languages) through your USSD app, and only reports a failure when code proves it."*

**Audience:** developers of African fintech, telco, health and agriculture products who ship USSD services, and the users their bugs hurt.

**Why it's a Resurrection:** a technology the industry wrote off, given modern agent-driven, property-tested quality assurance it never had.

---

## 3. What the judges will see (the demo)

A web app that looks like a 2000s brick phone:

- **Left: the phone.** A monochrome green LCD with a pixel font, a keypad that lights up on each press, and signal bars that drop when the network wobbles.
- **Right: the caller's mind.** Each keypress has a thought beside it in the caller's own voice: *"Na wetin be 'Beneficiary'? I go press 2."* There's also a fright meter (0 to 10) and a clock showing how long the session has left.
- **When the session dies:** the screen fades and a **tombstone** rises with an epitaph: *"Here lies Mama Ngozi, who sent ₦5,000 but timed out at the PIN."*
- **The haunting report:** each proven problem is a card with the measurement behind it (`E3 over_length: balance screen is 241 chars, limit 182`). Unproven complaints appear as greyed **whispers** with the reason they were set aside.
- **On the fixed bank:** *"Nothing proven. This caller rests in peace."*

**Trademark rule:** don't use "Nokia" (or any phone brand, or its ringtone) in the UI, the README or the video; the Kiroween rules forbid third-party trademarks without permission. Call it a "brick phone" or "feature phone". Make keypad sounds with the Web Audio API rather than sampling anything.

---

## 4. Core idea carried over from Ghost Visitors: the model speaks, code checks

- The LLM **plays the caller**: it reads the screen, decides the next keypress, and writes the report in the caller's voice.
- The **simulator measures** everything: reply length, timings, menu depth, whether a back option exists, and how the session ended.
- A complaint becomes a **haunting** only if it cites a measurement id **of the matching kind**. Otherwise it's a **whisper**, shown but marked unproven, with the reason.
- The model never decides what counts as proof; it can only point at it.

---

## 5. Architecture

```
ghost-callers/
├── .kiro/
│   ├── steering/          # product, tech, structure + domain steering (section 8.1)
│   ├── specs/             # one folder per spec (section 8.2)
│   ├── hooks/             # *.json hook files (section 8.4)
│   ├── settings/mcp.json  # project MCP servers (section 8.5)
│   └── agents/            # custom agent configs (section 8.6)
├── packages/
│   ├── protocol/          # USSD request/response types, the CON/END format, text parsing
│   ├── phone/             # the simulated phone: network, timing, screen, keypad
│   ├── callers/           # personas, the decide-act loop, LLM client
│   ├── evidence/          # measurements → evidence ids
│   ├── guard/             # haunting vs whisper rules
│   └── report/            # report model + epitaph
├── apps/
│   ├── haunted-bank/      # demo USSD service *919#, broken and fixed modes
│   ├── web/               # the brick-phone UI + report viewer + replay player
│   ├── cli/               # `ghost-callers haunt <url> ...`
│   └── mcp-server/        # Ghost Callers as an MCP server
├── eval/                  # run_eval + score (offline re-scoring) + committed runs
├── power/                 # Ghost Callers packaged as a Kiro power
├── .github/workflows/     # haunt.yml (CI that fails on proven hauntings)
└── docs/                  # KIRO_JOURNAL.md, screenshots, write-up drafts
```

### Stack (decide on day 1, then write it into `tech.md`)

- **TypeScript everywhere**, in a pnpm workspace.
- **Server:** Hono or Express for haunted-bank and the API. It should be light; avoid heavy framework builds (Homebound's Next.js build needed 16 GB).
- **UI:** Vite + React, with an open-licence pixel font (e.g. VT323 or Press Start 2P, both OFL) and Web Audio beeps.
- **Tests:** Vitest; **fast-check** for property-based tests (Kiro generates them from the spec).
- **LLM:** any OpenAI-compatible endpoint. Ollama with a small Gemma for local work and CI (free, no secrets); Gemini for the hosted demo's live mode.
- **Hosting the demo:** one small Node service. Render's free tier is fine for a light app, or anything similar.

### The USSD protocol being simulated (Africa's Talking style)

- The gateway POSTs form fields: `sessionId`, `serviceCode`, `phoneNumber`, `networkCode`, `text`.
- `text` holds **every input so far, joined with `*`**. It's empty on the first request, so `1*2*5000` means the user pressed 1, then 2, then typed 5000.
- The service replies in `text/plain`: `CON <menu>` keeps the session open; `END <message>` closes it.
- The reply must arrive within **10 seconds** (Africa's Talking documentation).
- **Screen limit:** 182 characters is the commonly cited USSD maximum, but some networks truncate lower. Make the limit configurable per persona's network. *(Verify a source before quoting it in the README.)*
- **Total session lifetime** varies by network. Make it configurable (default 180 s) and document it as an assumption, not a fact.

Because Ghost Callers speaks this exact format, it can test **any** Africa's Talking-compatible callback URL, including real apps in development, not just our demo bank.

---

## 6. The callers (personas)

Each caller has a **body** (how they use the phone) and a **lens** (which measurements apply to them).

| Caller | Body | Lens (what's measured for them) |
|---|---|---|
| **Mama Ngozi**, trader, Onitsha | Basic phone, 2G; reads Pidgin and simple English slowly (~120 words/min); about 1.2 s per keypress | Replies over the limit, session timeout, menus deeper than 4 levels |
| **Musa**, driver, Kano | Hausa-first, reads English; network drops at a set probability per step; redials after a drop | Session lost on drop, **double charge after a redial**, no way to check whether a transfer happened |
| **Chidi**, retired teacher, partially sighted | Large-text mode: fewer characters per line, so long menus mean scrolling and more time; slow, careful | Long screens, unclear confirmations (amount and recipient must be shown before the PIN) |
| **Tolu**, student, Ibadan *(stretch)* | Fast and impatient; mistypes about 1 in 10 digits | A wrong input ending the session instead of re-asking |

Persona files are data (JSON or YAML with a typed schema), not code, so new callers can be added without touching the engine.

**Voice and realism:** a steering file (section 8.1) covers how each persona speaks: Pidgin phrasing, naira formatting (`₦5,000`), what they'd plausibly understand. It also bans stereotypes and mockery: they're respected users, not jokes.

---

## 7. Evidence kinds and the guard

### What the simulator measures

| Kind | Proven when | Example evidence line |
|---|---|---|
| `over_length` | A reply exceeds the network's limit | `E3 over_length: balance screen 241 chars, limit 182` |
| `slow_reply` | The server took longer than 10 s | `E5 slow_reply: PIN step took 11.4 s` |
| `session_timeout` | Simulated reading + typing + server time passed the session lifetime | `E6 session_timeout: died at 187 s on 'Enter PIN'` |
| `deep_menu` | Steps to reach the goal exceed the persona's tolerance | `E2 deep_menu: transfer needs 6 screens` |
| `no_way_back` | A `CON` screen offers no back or exit option | `E4 no_way_back: 'Select bank' has no 0/00` |
| `input_kills_session` | An invalid input got an `END` instead of a re-prompt | `E7 input_kills_session: '50O0' ended the session` |
| `unclear_confirmation` | The PIN was asked for before the amount and recipient were shown | `E8 unclear_confirmation: PIN screen lacks recipient` |
| `pin_exposed` | PIN digits appear in any reply | `E9 pin_exposed: final message echoes the PIN` |
| `double_charge` | Redialling after a drop debited twice (from the bank's test ledger) | `E10 double_charge: 2 debits for 1 transfer` |
| `goal_not_completed` | The visit ended without reaching the success screen | `E1 goal_not_completed: never saw 'Transfer successful'` |

### Guard rules (identical in spirit to Ghost Visitors)

```
cites nothing                         → whisper: "cites no measurement"
cites an id that doesn't exist        → whisper: "cites E12, which was never measured"
complaint is about something unmeasurable → whisper: "'confusing wording' isn't measurable"
cites evidence of another kind        → whisper: "cites E3 (over_length), which doesn't show no_way_back"
otherwise                             → haunting, with the measurement attached
```

Note: "confusing wording" stays a whisper on purpose. The value is that everything marked proven *is* proven.

---

## 8. Using Kiro deeply (this wins the technical-implementation score)

Keep `docs/KIRO_JOURNAL.md` from day 1: a dated log of what each feature did, what surprised you, and where spec-driven work beat or lost to plain prompting. The Devpost write-up is drafted from it.

### 8.1 Steering (`.kiro/steering/`)

| File | Inclusion | Contents |
|---|---|---|
| `product.md` | always | Pitch, audience, categories, what's out of scope |
| `tech.md` | always | Stack, versions, test tools, "no heavy framework" rule |
| `structure.md` | always | The folder layout above, naming, where new things go |
| `guard-principle.md` | always | "The model speaks, code checks", stated as non-negotiable rules |
| `ussd-protocol.md` | fileMatch `packages/protocol/**`, `apps/haunted-bank/**` | Request fields, CON/END, `*` joining, limits, timing assumptions |
| `persona-voice.md` | fileMatch `packages/callers/personas/**` | How each caller speaks; respect, no stereotypes; naira formatting |
| `nigerian-context.md` | auto (description: "Nigerian languages, naira, networks, banking terms") | Pidgin/Hausa phrasing references, network names as generic labels |
| `security.md` | always | No real phone numbers or personal data; synthetic MSISDNs only; keys in env vars; the hosted demo may only call the built-in bank |
| `demo-design.md` | fileMatch `apps/web/**` | The brick-phone look, colours, pixel font, animation rules, no trademarks |

Generate the three foundation files with Kiro's **Generate Steering Docs** button, then edit them; write the rest by hand. Use `#[[file:...]]` references so steering points at live files (e.g. the persona schema) instead of copying them.

### 8.2 Specs (`.kiro/specs/<name>/` → `requirements.md`, `design.md`, `tasks.md`)

Write requirements in Kiro's EARS style ("WHEN ... THE System SHALL ...") so Kiro can pull properties out of them.

| # | Spec | Type | Core content |
|---|---|---|---|
| 1 | `ussd-protocol` | Feature, requirements-first | Request/response types, text parsing, CON/END validation, limits |
| 2 | `haunted-bank` | Feature | `*919#` with balance, transfer, airtime; **broken mode with planted bugs** (section 9) and fixed mode; a test ledger endpoint |
| 3 | `simulated-phone` | Feature | Network model (latency, drops), timing model (reading speed, keypress time), screen width |
| 4 | `caller-engine` | Feature, design-first | Persona schema, observe → decide → act loop, LLM client, step budget |
| 5 | `evidence-and-guard` | Feature | Measurement kinds, evidence ids, guard rules, report model, epitaphs |
| 6 | `brick-phone-ui` | Feature, design-first | Phone, thought panel, tombstone, report cards, replay player |
| 7 | `mcp-server` | Feature | Tools `list_callers`, `haunt`, `get_report` |
| 8 | `ci-haunting` | Quick Spec | GitHub Action with exit codes |
| 9+ | **Bugfix specs** | Bugfix | Open one for each real bug the eval finds (it will). Judges see the bugfix workflow used for real |

Run tasks with **"run all tasks"** where independent; Kiro runs them in parallel waves. Note in the journal what ran in parallel.

### 8.3 Property-based testing (Kiro IDE "Correctness")

Write these as requirements so Kiro extracts and generates them:

1. For any reachable screen in the **fixed** bank, every `CON` reply is within the limit.
2. For any reachable `CON` screen in the fixed bank, there is an input that goes back or exits.
3. For any random sequence of keypresses, the bank replies with valid `CON`/`END` text, never a server error, within 2 s.
4. For any transfer, the amount and recipient appear on screen before the PIN is requested.
5. For any transfer interrupted by a drop and retried, the ledger records at most one debit (idempotency).
6. PIN digits never appear in any reply.
7. **Guard soundness:** for any complaints and evidence, a complaint is a haunting if and only if it cites an existing evidence id of a matching kind.
8. **Parser round trip:** for any list of inputs without `*`, parsing the joined text returns the same list.

Run properties 1 to 6 against the **broken** bank too and record that they *fail* there. That's a striking demo moment ("Kiro's property tests found 5 of the 8 planted bugs before any ghost dialled") and a great journal entry comparing property tests with ghost callers. **They catch different things:** properties find structural bugs; callers find experience bugs like timeouts from slow reading.

### 8.4 Hooks (`.kiro/hooks/*.json`)

Check Kiro's "Hook types" page for the exact trigger names before writing these. The documented ones include `PostFileSave`, `PreToolUse`, `PostToolUse` and `Stop`.

| Hook | Trigger | Action |
|---|---|---|
| `menus-pbt-on-save.json` | PostFileSave, matcher `apps/haunted-bank/.*\.ts$` | command: run the property tests for the bank |
| `persona-schema-on-save.json` | PostFileSave, matcher `personas/.*\.(json\|ya?ml)$` | command: validate persona files against the schema |
| `guard-mapping-reminder.json` | PostFileSave, matcher `packages/evidence/kinds\.ts$` | agent prompt: "A new evidence kind was added; update the guard's kind mapping and add a property test for it" |
| `no-real-numbers.json` | PreToolUse on file writes | command: block writes containing patterns like real Nigerian MSISDNs or API keys |
| `quick-haunt-on-stop.json` | Stop, with a `confirm` prompt | command: run one caller against the bank and print the verdict ("Haunt before you finish?") |

### 8.5 MCP (`.kiro/settings/mcp.json`)

- **Build and use our own MCP server** (`apps/mcp-server`, stdio). Register it in the project's `mcp.json` so **Kiro's agent can haunt the bank while building it**: "Implement the airtime menu, then haunt it with Mama Ngozi and fix anything proven." This loop is the headline of the write-up.
- Tool names must match `^[a-zA-Z][a-zA-Z0-9_]*$` and stay under 64 characters including the server prefix (Kiro's validation rule).
- Optional: a fetch or Playwright MCP to screenshot the UI for docs.

### 8.6 Custom agent and power

- **Custom agent** `ghost-director` (`.kiro/agents/`): runs the eval, reads failures, and opens bugfix specs. Remember that custom agents don't load steering automatically; add `"resources": ["file://.kiro/steering/**/*.md"]`.
- **Kiro power** (`power/`): package Ghost Callers so any Kiro user can install it. The layout is `plugin.json` (keywords such as "ussd" and "feature phone"), `skills/haunt-ussd/SKILL.md`, and `mcp.json` pointing at the MCP server. This shows that we *made* a power, not just used one.

### 8.7 Kiro Crew (optional, only if it's real)

Use Crew to run the nightly eval on a schedule and report to Telegram, or to spawn one subagent per caller. Enter "Best Kiro Crew App" only if Crew does real work in the project. If not, skip it and don't claim it.

---

## 9. Haunted Bank `*919#` (the demo target)

Menus: `1. Check balance`, `2. Send money`, `3. Buy airtime`, `0. Exit`.

| # | Planted bug (broken mode) | Evidence kind | Fixed mode |
|---|---|---|---|
| 1 | Balance screen of about 240 characters with marketing text | `over_length` | Short balance, offer moved to a sub-menu |
| 2 | Send money takes 6 screens (bank, branch, account type, account, amount, PIN) | `deep_menu` | 4 screens: recipient → amount → confirm → PIN |
| 3 | "Select bank" has no back option | `no_way_back` | `0. Back` on every `CON` |
| 4 | Typing letters in the amount ends the session | `input_kills_session` | Re-ask: "Enter amount in numbers only" |
| 5 | The PIN step waits 11 s on a slow lookup | `slow_reply` | Cached lookup, under 1 s |
| 6 | Asks for the PIN before showing the recipient's name | `unclear_confirmation` | "Send ₦5,000 to ADA OKAFOR? 1. Yes 2. No" |
| 7 | Success message echoes the PIN | `pin_exposed` | Never echoes the PIN |
| 8 | Redialling after a drop repeats the transfer | `double_charge` | Idempotency key per transfer; shows "Last transfer: ₦5,000 to ADA, successful" on redial |

The bank exposes a **test-only ledger endpoint** (disabled in production mode) so `double_charge` is measured, not guessed. All phone numbers and names are synthetic.

---

## 10. The evaluation (numbers for the write-up)

- `eval/run_eval` sends every caller to the broken bank and the fixed bank, N times each, and commits each raw run as JSON.
- `eval/score` re-scores the committed runs **offline**, re-running the guard on the model's raw complaints, so anyone can check the numbers without a model.
- Report a table: planted bugs found (model alone vs with the guard), and false alarms (model alone vs with the guard). For each run, note what was changed before it.
- Expect surprises and keep them: a bug you didn't plant, a guard bug, a caller who "can't hear". These made the Ghost Visitors post.

---

## 11. CI

`.github/workflows/haunt.yml`:

1. Run the unit and property tests.
2. Install Ollama, pull a small Gemma, start haunted-bank in broken mode, and run a caller with `--fail-on-haunting`. **Expect exit code 3.**
3. Same against fixed mode. **Expect exit code 0.**
4. Write the caller's report to the job summary.

No API keys or secrets are needed, so anyone who forks gets a working check. Skip docs-only pushes and cancel superseded runs.

---

## 12. Hosted demo (the required working-app URL)

- **Replay mode, the default:** plays committed eval runs in the brick-phone UI. It's instant, free, and works even if the LLM is down. This is what judges see first.
- **Live mode:** runs a real caller against the **built-in** bank only, rate-limited, using the Gemini key from an env var.
- **Never** let the hosted app call arbitrary URLs. That would let strangers use the server to attack other sites (server-side request forgery). Arbitrary URLs are for the CLI, CI and MCP, which run on the user's own machine.
- Keep it up through judging (well past Dec 4).

---

## 13. Fallback category: Skeleton Crew

If Resurrection looks crowded near the deadline, the same work fits Skeleton Crew, which requires **two distinct apps from one template, in two separate folders**:

- **The template:** a USSD app starter (menu state machine, `CON`/`END` helpers, back and timeout handling, idempotency helper) with Ghost Callers and the property tests built in.
- **App 1:** an ajo (rotating savings group) line where members pay in and check the payout order.
- **App 2:** a clinic queue line where patients book a slot and get a reminder.

Decide by **Nov 26**; the category is picked at submission.

---

## 14. Schedule

Kiroween comes after NEAR (Nov 14) and UGREEN Round 1 (Nov 15).

| Dates | Work |
|---|---|
| **Before Nov 16** (small slots only) | Request and redeem credits. Attend the Nov 11 build session. Read Kiro's spec, hook, steering, MCP and power docs. No project code yet |
| **Nov 16–17** | Create the repo in Kiro; MIT licence (visible in GitHub's About panel); steering files; specs 1 and 2 (protocol, haunted bank) and their property tests. Start `KIRO_JOURNAL.md` |
| **Nov 18–20** | Specs 3–5: simulated phone, caller engine, evidence and guard. First caller completes a visit end to end on the CLI |
| **Nov 21–23** | MCP server; register it in Kiro and run the build-and-haunt loop. Hooks. First eval run plus bugfix specs for what it finds |
| **Nov 24–26** | Brick-phone UI: phone, thought panel, tombstone, report cards, replay player. **Decide the category** |
| **Nov 27–28** | Deploy the hosted demo (replay + live). CI workflow green. Eval runs 2–3; final numbers |
| **Nov 29–30** | Kiro power package; custom agent; optional Crew. README polish |
| **Dec 1** | Record the video. Publish the social post (#KiroweenHackathon26 at the **start** of the post) |
| **Dec 2** | Write and publish the blog post (DEV), saying it's written for Kiroween 2026. Draft the Devpost write-up from the journal |
| **Dec 3** | Submit on Devpost (a full day early). Check every link from a logged-out browser |
| **Dec 4** | Buffer only. The deadline is 11:00pm Nigeria time |

---

## 15. Submission checklist

- [ ] Public **GitHub** repo (GitLab and Bitbucket aren't accepted), with an OSI licence visible in the About panel
- [ ] `.kiro/` at the root with specs, hooks and steering; **not** in `.gitignore`
- [ ] README: problem, how to run it in 3 commands, how to haunt your own USSD app, honest limits, credits
- [ ] Working app URL (replay mode works with no login)
- [ ] YouTube video, public, **under 3 minutes**, showing it working; no trademarks or copyrighted music
- [ ] Category: Resurrection (or Skeleton Crew)
- [ ] Kiro write-up covering every feature used: specs (and spec vs prompting), hooks, steering, MCP, property tests, powers, custom agent, Crew if used
- [ ] Bonus: blog post URL, social post URL
- [ ] Credit line: *"Inspired by my earlier project Ghost Visitors (link), which sends AI personas through websites. Ghost Callers is a new project built from an empty repo for Kiroween, for USSD instead of the web."*
- [ ] AI disclosure where required (DEV posts: say how AI was used)

---

## 16. Video script (under 3 minutes)

1. **0:00–0:20, the hook.** Black screen, a keypad beep, the phone lights up: `*919#`. Voice-over: *"Hundreds of millions of people bank on menus like this. Nobody tests them like the people who use them."* (Use a sourced number or drop it.)
2. **0:20–1:10, a death.** Mama Ngozi tries to send ₦5,000 on the broken bank. Thoughts appear beside each keypress; the clock runs down; the session dies at the PIN; the tombstone rises.
3. **1:10–1:40, the proof.** Her report: three hauntings, each with its measurement. One whisper that was set aside ("confusing wording isn't measurable"). *"The model speaks. Code checks."*
4. **1:40–2:10, Musa's double charge.** The drop mid-transfer, the redial, two debits in the ledger. Then the fixed bank: "Last transfer: successful". He rests in peace.
5. **2:10–2:45, built with Kiro.** Quick cuts: a spec with property tests failing on the broken bank; a hook firing on save; Kiro's agent calling the Ghost Callers MCP tool to haunt the menu it just wrote; the CI check going red, then green.
6. **2:45–3:00, the close.** *"Ghost Callers. Point it at your USSD app before your users find out."* Repo and demo URL on screen.

---

## 17. Risks and what to cut

| Risk | Mitigation |
|---|---|
| Small local models misbehave (format drift, nested JSON) | Reuse the Ghost Visitors lessons: one normalizer for actions, a separate report prompt, evidence ids pulled out of quoted lines |
| Runs are slow on CPU | Replay mode for the demo; a short step budget; CI uses one caller |
| Kiro credits run out | Auto model for routine tasks; save heavier models for specs and design |
| Network timings are unverified | Make them configurable and state them as assumptions in the README |
| Scope creep | Cut in this order: Tolu (4th caller), Crew, custom agent, airtime menu, live mode on the hosted demo |

**Never cut:** the guard, the eval with numbers, property tests, the MCP build-and-haunt loop, the tombstone moment, the hosted replay demo.

---

## 18. Open decisions (fill in as you go)

- [ ] Final name check (GitHub, Devpost, DEV) for "Ghost Callers"
- [ ] Hono vs Express
- [ ] Which LLM for the hosted live mode, and its cost cap
- [ ] Hosting provider for the demo
- [ ] Resurrection vs Skeleton Crew (by Nov 26)
- [ ] Whether to integrate Africa's Talking's sandbox simulator as a second target (nice proof it works on a real gateway format)
