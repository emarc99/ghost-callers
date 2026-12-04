# Kiro Journal

A dated log of how each Kiro feature was used while building Ghost Callers: what it did, what worked, what surprised me, and where spec-driven work beat or lost to plain prompting. The Devpost write-up and the DEV post are drafted from this file.

---

## Day 1: 2026-12-02

### Feature Used

- Steering: three foundation docs (`product.md`, `tech.md`, `structure.md`, all `always`) and six scoped domain docs: `security.md` and `guard-principle.md` (`always`), `nigerian-context.md` (`auto`), `ussd-protocol.md`, `persona-voice.md` and `demo-design.md` (`fileMatch`, each tied to the folders it applies to).
- Requirements-first feature spec `ussd-protocol` (`requirements.md`, `design.md`, `tasks.md`) for `packages/protocol`. Requirements are EARS; the design lists 35 correctness properties.
- "Run all tasks" execution of `tasks.md`: 91 task entries in 21 dependency waves, up to 5 `spec-task-execution` sub-agents at a time.
- Property-based tests with fast-check 4.11 on Vitest 5.1.

### What Worked

- All 91 tasks completed. Final run: `pnpm install`, `typecheck`, `build` and `test` all exit 0; 14 test files, 624 tests, about 3.7 s. 35 fast-check properties, 100 runs each.
- `src/purity.test.ts` parses every source module with the TypeScript compiler API and fails on non-relative or `node:` imports, imports of test or test-support files, and any use of `process`, `Buffer`, `Date`, `Math.random`, timers or `fetch`. It found no violations, and fixture tests confirm it flags each case.
- `src/package.test.ts` checks the manifest, the tsconfigs, the `exports` condition order and the build program, so `dist/` holds no test files and no `src/testing` code.
- Typecheck and tests pass on a fresh clone with no `dist/`, and still pass after a build.
- Committed as three Conventional Commits: root config, package source, test suites.

### What Surprised Me

- Kiro parses the file-reference syntax (hash, double square brackets, `file:`) even inside inline code spans. I deferred the `schema.ts` reference until Spec 4 instead of writing it into a steering doc.
- Reviewing the spec before any code turned up 10 real problems. Examples:
  - `fc.fullUnicodeString()`, which the first design used, was removed in fast-check 4 and is `undefined` in 4.11. The replacement `fc.string({ unit: "binary" })` produces no lone surrogates, so they need their own generator.
  - `URLSearchParams` replaces lone surrogates with U+FFFD, so the request round-trip property holds only for well-formed text. A second property pins the replacement.
  - The first design had no rule against error messages echoing input. Reply bodies and field values could have ended up in committed run JSON. The fix: messages name only the field, index or check, plus a no-echo property.
  - The build config would have written compiled JS into `src/` and compiled test helpers into `dist/`.
- During implementation (not in the review), `new URLSearchParams(body)` turned out to strip one leading `?`, so `?sessionId=...` decoded as `sessionId`. `decodeRequest` now prepends `?` and a test pins the behaviour.
- Vitest 5 applies the custom `@ghost-callers/source` export condition only through `ssr.resolve.conditions`. Setting `resolve.conditions` alone did nothing.
- `fc.record` in fast-check 4 sometimes builds null-prototype objects, which fail `toStrictEqual` against plain objects until `{ noNullPrototype: true }` is set.
- GSM 03.38 septet 0x09: the spec glyph is capital `Ç` (U+00C7); the Unicode mapping file uses lowercase `ç` (U+00E7). I kept the spec, so `ç` counts as non-GSM-7. A test pins this.
- One sub-agent failed with a "high load" service error before doing any work. I stopped, retried it, and it completed.

### Spec vs Prompting Notes

- Spec review plus EARS requirements and written properties caught protocol and security problems before any code existed. I would likely have found them later, if at all, with ad-hoc prompting.
- 91 tasks was heavier than a hackathon needs: one sub-agent per property test meant many small runs, and some sub-agents could not read `tsc` output separately from Vitest. Specs 2 to 7 will be scoped tighter, about 8 to 10 top-level tasks each.

---

## Day 2: 2026-12-03

### Feature Used

- Requirements-first feature spec `haunted-bank` (`requirements.md`, `design.md`, `tasks.md`) for `apps/haunted-bank`, scoped to 9 top-level tasks.
- Dual-mode fast-check property tests: each property runs against fixed mode (must hold) and broken mode (must find a counterexample), with seed 919 and 100 runs each.
- A Vitest `--mode pbt-matrix` writer that generates `results/pbt-broken-mode.json`, plus a drift test that re-runs the matrix in default mode and compares it with the committed file.
- Design-First feature spec `brick-phone-ui` (`design.md` → `requirements.md` → `tasks.md`) for `apps/web`, with 9 top-level tasks. This is the first browser app and the first `.tsx` in the repo.
- Task execution with `spec-task-execution` sub-agents, in dependency waves.
- fast-check properties over generated runs, plus `renderToStaticMarkup` tests for the report cards, so no DOM library is needed.
- A Vitest `--mode web-fixtures` writer for the two committed replay fixtures (broken and fixed).
- Task 9 as a checkpoint: repo-wide checks (9.1), a bundle acceptance check with PowerShell `Get-ChildItem` and `Select-String` on `apps/web/dist/` (9.2), then this entry (9.3).
- The `eval` harness, built by direct prompting with no spec: `eval/run_eval.mjs` (live runner on an in-process Haunted Bank, with LLM retry and pacing and `--skip-existing`), `eval/seeds.mjs` (deterministic seed probe), `eval/score.mjs` (offline scorer) and 3 offline test suites. `eval/` is a small pnpm workspace package, because the repo root cannot resolve `@ghost-callers/*`.
- First live eval: 3 callers × 2 modes × 2 seeds = 12 runs, committed as raw JSON in `eval/runs/` with `eval/summary.json`.

### What Worked

- 103 new tests, 727 in the repo (624 from `ussd-protocol` plus 103). `typecheck`, `build` and `test` all exit 0.
- The `@ghost-callers/haunted-bank/engine` subpath is pure and browser-safe. `src/engine/purity.test.ts` checks that engine imports are relative or `@ghost-callers/protocol` only, with no `process`, `setTimeout` or `Date.now`.
- The drift-checked `results/pbt-broken-mode.json` shows the property suite catches 6 of the 8 planted bugs: `over_length`, `no_way_back`, `slow_reply`, `unclear_confirmation`, `pin_exposed` and `double_charge`. It leaves `deep_menu` and `input_kills_session` for the AI callers to find.
- `brick-phone-ui` web tests: 12 files, 213 passed, 1 skipped. The skipped test is the fixture writer, which runs only in `--mode web-fixtures`.
- Repo-wide `pnpm test`: 63 files, 1297 passed, 2 skipped. `pnpm typecheck` and `pnpm build` were part of 9.1 as well.
- The root `vitest.config.ts` did not need the `oxc: { jsx: { runtime: "automatic" } }` entry that task 7.3 allowed for. The `.tsx` tests were transformed as they were, so the config has no `oxc` entry.
- The bundle acceptance check (9.2) found the hashed VT323 and `OFL.txt` files in `dist/assets/`. It also checked the CSP meta tag, and searched `dist/` for `hono`, `@hono`, quoted `node:` import specifiers, `data:font` and the two Google font hosts.
- Sub-agent design notes: `AudioContextLike` is a small structural interface instead of the DOM audio types, so the tests need no DOM. The Phone mounts its physical-key listener only while the Dial tab is active.
- `pnpm eval:score` re-measures and re-judges every committed run with no LLM and no network. **12/12 runs reproduced their committed verdicts**, and a fresh re-score is byte-identical to `eval/summary.json`.

  | | Model alone (raw complaints) | With Guard (proven hauntings) |
  |---|---|---|
  | Planted bugs found on broken (of 8) | 7 | 7 |
  | False alarms on fixed (6 runs) | 7 | 0 |
  | Whispers demoted | n/a | 10 (7 on fixed, 3 on broken) |

- The 7 proved kinds are `over_length`, `deep_menu`, `no_way_back`, `slow_reply`, `unclear_confirmation`, `pin_exposed` and `double_charge`. Musa on seed 18: the line drops on his PIN request (step 7), the bank has already debited `D1`, his redial opens a new session and debits `D2`, and the scorer proves `double_charge` from the test ledger (`E8`: 2 debits of NGN 5,000 in one visit).
- `apps/web` bundles all 12 runs (12 run chunks), and its own loader accepts every file and skips `summary.json`. The Exorcism Diff banner reads 26 proven hauntings, 1 double debit and 5/6 transfers on broken, against 0, 0 and 6/6 on fixed. Repo-wide `pnpm test`: 66 files, 1429 passed, 2 skipped. Breaking the runner in 12 specific ways made the suite fail every time.

### What Surprised Me

- A naive "no PIN substring on any screen" property would have failed on fixed mode. fast-check generated PINs such as `0000` and `0001`, which match the synthetic account numbers printed on legitimate screens. I split it into Property 6a (PIN non-interference: changing the PIN changes no reply) and Property 6b (a literal PIN check that filters out PINs matching other numbers on screen). On broken mode the failure shrinks to `0000` against `0001`.
- I hand-built `formatNaira` instead of using `Intl.NumberFormat`. Locale formatting can emit non-breaking spaces, which are not GSM-7 and would silently push a reply into UCS-2 and shrink its screen limit.
- `brick-phone-ui`: the fixture generator uses seed 4, not 2. With seed 2 the broken run drops at the PIN step: the balance check shifts the network draws. Seeds that give no drop in both the broken and the fixed run start at 4, 9, 10, 11, 15. I kept seed 4, the first of them.
- The first bundle grep for `node:` matched React DOM's selection code, which contains the object literal `{node:n,offset:...}`. That is not a Node import. Task 9.2 now matches only quoted `node:` import specifiers, and does not loosen the other patterns.
- The source maps carry workspace comments, for example `honoured` in `packages/protocol/src/timing.ts`. Matching `hono` as a whole word keeps that out of the results.
- The 8th planted bug, `input_kills_session`, cannot be found by these callers: it is in no persona's lens, so 7/8 is the ceiling until a persona such as Tolu covers it.
- Guard rules 2, 3 and 4 never fired on the real model. All 10 demoted whispers are rule 1: complaints with no citation and a vague kind such as `accessibility`, `speed` or `general`. The offline stub exercises rules 2 to 4, but the real model did not make one wrong citation.
- Model alone claimed the same 7 kinds the guard proved. On this data the guard's gain is the false-alarm column (7 to 0), not bugs found.
- No run passed 115.2 s of the 180 s session limit (Mama Ngozi on seed 4), so `session_timeout` was never measured.
- Musa's tombstone reads "found no way back", not "was charged twice". The epitaph uses the kind of the first haunting, and here that was `no_way_back`.

### Spec vs Prompting Notes

- Scoping `haunted-bank` to 9 top-level tasks kept the quality the same as `ussd-protocol` and cut execution time in half.
- One sub-agent attempt failed to connect and another timed out after writing nothing. I re-dispatched both and they completed.
- `simulated-phone` (`packages/phone`), capped at 7 top-level tasks, finished in about 30 minutes with 69 tests and 9 fast-check properties passing. The design review settled three things before any code was written. It caught `elapsedSessionMs` not advancing on the dropped and failed branches. It ranked the network profiles `2G-Rural` > `2G-Weak` > `3G-Urban` to match `nigerian-context.md`. It also moved simulated drops to the return path, after `gateway.send`, so the bank still applies a debit the caller never sees confirmed and a redial can double-charge without special-casing.
- Design-First feature spec `caller-engine` (`packages/callers`), run as `design.md` → `requirements.md` → `tasks.md` with 8 top-level tasks. It finished in about 24 minutes with 134 tests passing. I wired the live file reference into `.kiro/steering/persona-voice.md` once `schema.ts` landed. Property 6 caught a real citation provenance bug: `\u0045 3` in a JSON reply decodes to `E3` although the raw reply never contains that token. I fixed it by keeping only cites whose id appears as a token in the raw reply. Design review also caught a demo gap early: no caller visited `1. Check balance`, so `over_length` would never have triggered. I updated Mama Ngozi's goal and widened the Mama Ngozi and Musa lenses.
- Requirements-first feature spec `evidence-and-guard` built 4 packages (`evidence`, `guard`, `report`, `cli`) in 9 top-level tasks, leaving 1,050 tests green repo-wide. The Guard Soundness iff property passed 300 runs on the first try with nothing loosened. A test caught a real security bug: `screenLabel` cut labels to 40 characters before masking the PIN, so the cut landed inside `1234` and a summary read `...with PIN 12`. It now masks, cuts, then masks again. The design caught three problems before code: the service-agnostic menu-depth stack (resets on the main menu, ignores hint re-prompts, pops on `0`/`00`) stops Mama Ngozi's balance check from falsely tripping `deep_menu` on the fixed bank; diffing the ledger before and after the visit keeps stale debits out of `double_charge`; and the 30 s gateway timeout lets an 11 s reply measure as `slow_reply` instead of timing out.
- Requirements-first feature spec `mcp-server` (`apps/mcp-server`) built a stdio MCP server with `@modelcontextprotocol/sdk@1.32.2` and `zod@4.6.7` in 5 top-level tasks, adding 26 tests for 1,076 repo-wide. Kiro blocked the agent from writing `.kiro/settings/mcp.json` directly, so registering the server needed a human step: I created the file myself. The file holds no secrets. The server reads the repo-root `.env`, resolved from `import.meta.url`, so the LLM key never appears in the MCP config.
- Windows PowerShell 5.1 writes UTF-8 with a BOM, which broke `.kiro/hooks/*.json`. Stripping the BOM made all 6 v1 hooks appear live, and `quick-haunt-on-stop` fired right at turn end. First live `#MCP ghost_callers` haunt (Mama Ngozi, seed 2, broken vs fixed): broken produced 3 proven hauntings (`E1 over_length`, `E2 no_way_back`, `E3 goal_not_completed`) plus a tombstone. Fixed produced 0 hauntings (`LINE EXORCISED · 0 HAUNTINGS`) and caught a real LLM false alarm (*"The process get too many steps..."*, no measurement) by demoting it to a Whisper. Kiro also triggered `haunt_busy` by calling two haunts in parallel. I opened the genuine bugfix spec `caller-branch-loop` after Mama Ngozi looped `1 → 0 → 2 → 0 → 3 → 0` between Select bank and Select branch.
- `brick-phone-ui`: writing the design first, with the frame, timeline and masking algorithms written out, gave the sub-agents one fixed target. The only change task 9 needed was the narrower `node:` pattern.
- Not verified, because no agent here drives a browser: real timer behaviour (the 11 s PIN delay and the 180 s session expiry), live sound, physical keys, the LCD fade and the layout.
- The manual pass in `pnpm --filter @ghost-callers/web dev` is for a human, because the dev server never exits. It covers the banner before Play, both tabs, sound only after the first click, mute, large-text paging if a large-text run exists, reduced motion removing the fade, rise and heartbeat animations, and only the two colours inside the LCD. It has not been done yet.
- `eval` seed selection needed code reading, not a guess. Musa's PIN request is 7, not 9 (9 is Mama Ngozi's, who checks her balance first), and a reply dropped on the PIN request is still debited, because the bank answers before the phone applies the drop. The probe replays the phone's PRNG and matches the real session code on 3 personas × 60 seeds × 30 requests.
- `--skip-existing` has to treat an `llm_error` file as invalid: an API burst writes exactly those files, so skipping them would defeat the flag.
- Mutation-testing the retry and skip code went wrong once. A batch that printed nothing left a mutation in `run_eval.mjs` (the `continue` after a skip was missing). I found it because tests failed with no matching cause, restored the file and redid every check from a copy I had read. A flaky overlap test then exposed a real flaw: pacing start times reserved up front could fire together after a stalled timer. Overlapping calls now queue.
- Not verified: whether retries fired during the live run, because the run files do not record them. They show no decision failures, 7 repairs on decision replies and 12 on report replies.

---

## Day 3: 2026-12-04

### Feature Used

- Quick spec `ci-haunting` (clarify, requirements, design, tasks), capped at 3 top-level tasks and 20 sub-tasks, 9 of them optional (the shared generators and 8 properties). Tasks 1 and 2 ran in parallel, the rest in dependency waves with `spec-task-execution` sub-agents.
- `.github/workflows/haunt.yml` with no secrets. `verify` runs install, typecheck, build, test and `eval:score`. `live-haunt` installs Ollama, pulls `gemma3:1b`, starts Haunted Bank on `127.0.0.1:3919`, expects exit 3 on broken and exit 0 on fixed, retries only on exit 1 (up to 3 attempts) and resets the ledger before every attempt.
- `scripts/haunt-summary.mjs` renders the CLI's `--out` JSON into `$GITHUB_STEP_SUMMARY`: a header plus one PIN-masked bug receipt per proven haunting. It never fails the job.
- Quick spec `web-polish` (3 top-level tasks, 21 sub-tasks, 4 optional): a `Load Your Own run.json` picker and drop zone in the replay player, a bevelled phone chassis with a speaker grille, and a side-by-side Exorcism Diff scorecard. The faint scanlines went on the bezel only, because `demo-design.md` allows just the two LCD colours inside the screen, and a stylesheet test now fails if any `.lcd` rule adds a third. Web tests went from 216 to 264 passed (1 skipped), and repo-wide `pnpm test` shows 71 files, 1501 passed, 2 skipped. The reduced-motion audit also found an older bug: the replay drain bar kept sliding under `prefers-reduced-motion`, because a later rule overrode the entry.

### What Worked

- 24 new tests (16 example tests, 8 fast-check properties). Repo-wide `pnpm test`: 68 files, 1453 passed, 2 skipped. `typecheck`, `build` and `eval:score` (12/12 reproduced) pass.
- The retry and exit-code logic ran locally under Git Bash and WSL with stubbed `node` and `curl`, for exit sequences `3`, `1,1,3`, `1,1,1`, `0`, `2` and `5`, and for failed resets.

### What Surprised Me

- Property 3 (the PIN never appears) cannot hold for every 4-digit PIN. `formatBugReceiptMarkdown` masks only standalone digit runs and prints the synthetic phone number unmasked, so `2348` or `0000` can appear inside `+2348000000001`. The generator now limits PINs to a first digit of 1, 5, 6, 7 or 9, and the test records why. The assertion was not weakened.
- Actions' default `run` shell is `bash -e` without `pipefail`, so every multi-line step starts with `set -euo pipefail`. The design sketch reset the ledger once before the retry loop, which would leave retried attempts with a dirty ledger. The reset now sits inside the loop.
- Mama Ngozi's lens has no `double_charge`, so `--ledger-url` only makes the CLI read the ledger before and after her visit.
- The first live `live-haunt` run on GitHub: `gemma3:1b` on CPU ended in `decision_failed` 5 of 6 times. The same job also produced a real Rule 2 demotion, a whisper citing `E1`, which that run never measured (Day 2's 12 eval runs had none). I switched the runner to `qwen2.5:3b` and Mama Ngozi seed 4, whose committed broken run reaches `goal_reached` with 6 hauntings where seed 2 ends `dropped`. Not verified: `qwen2.5:3b` has not run on GitHub yet, and it is unknown whether 3 CPU attempts per mode fit the 45-minute job limit.

### Spec vs Prompting Notes

- The clarify phase settled three decisions before any YAML existed: retry only inconclusive runs (exit 1), keep the model name in one workflow-level variable, and add a tested renderer script instead of inline shell.
- Requirement 3.7 (`verify` sets no `GHOST_LLM_*` variable) conflicts with 4.4 (`GHOST_LLM_MODEL` at workflow level). I kept 4.4 and read 3.7 as "no job-level or step-level `GHOST_LLM_*`". The requirements text is not reworded.
- Not verified: `live-haunt` has not run on GitHub (it needs Ollama and a model pull on a runner), and `actionlint` was not run. Whether `gemma3:1b` finishes a visit inside the 180 s LLM timeout is unknown.

---

<!--
Template for later days (copy above the line):

## Day N: YYYY-MM-DD

### Feature Used

-

### What Worked

-

### What Surprised Me

-

### Spec vs Prompting Notes

-
-->
