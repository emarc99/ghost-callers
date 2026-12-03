# Implementation Plan: Brick Phone UI

## Overview

Build `@ghost-callers/web` (`apps/web`) in TypeScript and React 19 on Vite 8, following the design's nine implementation slices. The order is: scaffold the app with its browser boundary, its CSP and the self-hosted VT323 font; then generate the two Mama Ngozi fixture runs and the run loader; then the Exorcism Diff banner and the PBT matrix; the sound engine; the phone (LCD, signal bars, Session Pulse, keypad); the replay; the report cards; the Dial tab; and last, the final checks and the journal entry.

App source uses `ESNext`/`Bundler` resolution, `import type` for type-only symbols (`verbatimModuleSyntax`), and narrows `noUncheckedIndexedAccess` lookups without `!`. Pure logic (loader, stats, timeline, player, frame, LCD wrap, signal bars, dial reducer, sound engine) has no DOM, clock or randomness; React components own the only timers. Tests run offline in Node with no DOM library: components render with `react-dom/server` `renderToStaticMarkup`, the clipboard is a plain object, and the sound engine gets a fake `AudioContext` factory. Run commands from the repo root in PowerShell, and only commands that exit: never `pnpm test:watch` or the dev server.

## Tasks

- [x] 1. Scaffold `apps/web`, the browser boundary and the font
  - Suggested commit: `feat(web): scaffold the brick phone app with a browser boundary`
  - [x] 1.1 Add the catalog entry, the package, the tsconfig and `index.html`, then install
    - In the `# apps/web` group of the `catalog:` block in `pnpm-workspace.yaml`, add `"@fontsource/vt323": ^5.3.0`. This is the only new catalog entry
    - Create `apps/web/package.json`: name `@ghost-callers/web`, `"version": "0.0.0"`, `"private": true`, `"license": "MIT"`, `"type": "module"`, no `exports` map. Scripts: `"dev": "vite"`, `"build": "vite build"`, `"preview": "vite preview"`, `"typecheck": "tsc --noEmit"`, `"fixtures": "vitest run --root ../.. --mode web-fixtures apps/web/src/runs/fixtures.test.ts"`
    - `dependencies`: `react`, `react-dom` and `@fontsource/vt323` as `"catalog:"`; `@ghost-callers/haunted-bank`, `@ghost-callers/report`, `@ghost-callers/evidence`, `@ghost-callers/protocol`, `@ghost-callers/callers`, `@ghost-callers/guard` and `@ghost-callers/phone` as `"workspace:*"`. `devDependencies`: `@vitejs/plugin-react`, `@types/react` and `@types/react-dom` as `"catalog:"`. Don't re-add `typescript`, `vitest`, `fast-check`, `vite` or `@types/node`, which are root devDependencies
    - Create `apps/web/tsconfig.json`: extends `../../tsconfig.base.json`; `module: "ESNext"`, `moduleResolution: "Bundler"`, `lib: ["ES2023", "DOM", "DOM.Iterable"]`, `"jsx": "react-jsx"`, `types: ["vite/client", "node"]`, `noEmit: true`; `include: ["src", "build", "vite.config.ts"]`. Create no `tsconfig.build.json`: the app ships a Vite bundle, and `tsc` only typechecks
    - Create `apps/web/index.html`: `<html lang="en">`, a `<div id="root">` and `<script type="module" src="/src/main.tsx">`, with no external link, font or script
    - Run `pnpm install` so the workspace links the app and fetches the font package
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5_
  - [x] 1.2 Write `build/plugins.ts` and `vite.config.ts`
    - `build/plugins.ts`: `RUNTIME_ALLOWED` (`react`, `react-dom/client`, `@ghost-callers/haunted-bank/engine`, `@ghost-callers/report`, `@ghost-callers/evidence`, `@ghost-callers/protocol`, `@fontsource/vt323/400.css`), `TYPE_ONLY_ALLOWED` (those plus `@ghost-callers/callers`, `@ghost-callers/guard`, `@ghost-callers/phone`), `forbiddenSpecifier` exactly as in the design (Node built-ins and `node:*`, `hono`, `hono/*`, `@hono/*`, the haunted-bank root and every subpath other than `/engine`, `@ghost-callers/callers/personas`, `@ghost-callers/callers/openai`, `@ghost-callers/phone/gateway`)
    - `browserBoundary()`: `enforce: "pre"`; `resolveId` calls `this.error` with a message naming the specifier and the importer path for any forbidden specifier from any module in the graph
    - `contentSecurityPolicy()`: `apply: "build"`; `transformIndexHtml` inserts `<meta http-equiv="Content-Security-Policy" content={CSP}>` as the first child of `<head>`. Export `CSP` with the exact policy from Requirement 17.2
    - `vite.config.ts` as in the design: `base: "./"`, plugins `browserBoundary()`, `contentSecurityPolicy()`, `react()`, `@ghost-callers/source` ahead of `defaultClientConditions` in `resolve.conditions` and ahead of `defaultServerConditions` in `ssr.resolve.conditions`, `build: { target: "es2023", sourcemap: true, assetsInlineLimit: 0 }`. Import `./build/plugins` without an extension
    - _Requirements: 1.6, 1.7, 2.3, 17.2_
  - [x] 1.3 Write `src/config.ts`, `src/main.tsx`, the `src/App.tsx` shell, `src/styles.css` and `src/assets/fonts/OFL.txt`
    - `config.ts`: the `Speed`, `UiConfig` and `AudioConfig` types and the frozen `UI_CONFIG` with the design's defaults (service code `*919#`, replay timings, LCD 20 × 6 with `pageFlipMs` and `glyphAspect`, 4 signal bars, audio parameters, `copyFeedbackMs: 2000`, dial phone number `+2348000000050`, `serverDelayScale: 1`, `pulseTickMs: 250`, `maxTypedLength: 20`). Protocol limits never live here
    - `main.tsx`: import `@fontsource/vt323/400.css` once, then `./styles.css`; render `<App />` into `#root` with `createRoot` from `react-dom/client`, narrowing a missing root element instead of using `!`
    - `App.tsx` shell: a `role="tablist"` with `Watch Ghost Replay` (selected on open) and `` `Dial ${UI_CONFIG.serviceCode} Yourself` ``, with placeholder panels that later tasks fill; a footer that links `VT323 font, SIL Open Font License 1.1` to `./assets/fonts/OFL.txt?url` and states `All names, numbers and accounts are synthetic.`. Say "brick phone" or "feature phone" only; no URL input, query parameter or environment variable
    - `styles.css`: LCD background `#9BBC0F` and ink `#0F380F` only; `.lcd { font-family: "VT323", monospace; }` and the system font stack everywhere else; a plain rounded chassis with no logo or brand text; a `prefers-reduced-motion: reduce` block that shows the LCD fade, the Tombstone and the heartbeat in their end states without animation. No `@import` of a package and no `url()` to another origin
    - `src/assets/fonts/OFL.txt`: a byte-for-byte copy of `@fontsource/vt323/LICENSE` from the installed package
    - _Requirements: 1.8, 7.1, 9.6, 11.1, 11.6, 12.1, 12.3, 12.6, 17.1, 17.3, 17.4, 17.5_
  - [x] 1.4 Write the boundary and font test in `build/plugins.test.ts`
    - Static scan of the Runtime_Source (every file under `src/` except `*.test.ts(x)` and `src/testing/**`): collect `import`, `export ... from` and dynamic `import()` specifiers and tell `import type` apart from runtime imports. Runtime imports are relative paths inside `apps/web/src` (CSS and `?url` assets included) or `RUNTIME_ALLOWED`; `import type` may also name callers, guard and phone. `import.meta.glob` appears only in `src/runs/sources.ts`, and every positive pattern ends in `.json`. No file references `process`, `require` or `Buffer`
    - Test files and `src/testing/**` import from the Haunted_Bank only through `@ghost-callers/haunted-bank/engine`
    - `forbiddenSpecifier` returns a reason for `node:fs`, `fs`, `hono`, `hono/cors`, `@hono/node-server`, `@ghost-callers/haunted-bank`, `@ghost-callers/haunted-bank/server`, `@ghost-callers/callers/personas`, `@ghost-callers/callers/openai` and `@ghost-callers/phone/gateway`, and `null` for every `RUNTIME_ALLOWED` and `TYPE_ONLY_ALLOWED` specifier and for relative paths
    - `contentSecurityPolicy()`'s `transformIndexHtml` puts the CSP meta tag first in `<head>` with the exact `CSP` string
    - Font checks, resolving both package files with `createRequire(import.meta.url).resolve(...)` from `apps/web`: `OFL.txt` equals `@fontsource/vt323/LICENSE` after normalizing `\r\n` to `\n` and contains `SIL Open Font License`; `@fontsource/vt323/400.css` contains no `http:` or `https:`, every `url(...)` in it starts with `./files/`, and it declares `font-family: 'VT323'`
    - **Property 12: The browser bundle stays inside the boundary**
    - **Validates: Requirements 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 12.4, 12.5, 18.4**
  - [x] 1.5 Checkpoint: scaffold
    - Run `pnpm typecheck`, `pnpm vitest run apps/web` and `pnpm --filter @ghost-callers/web build`, and make sure all three pass. Ask the user if questions arise.

- [x] 2. Fixtures and the run loader
  - Suggested commits: `test(web): generate Mama Ngozi fixture runs from the real pipeline` (the generator and the two JSON files), then `feat(web): load committed eval runs or bundled fixtures`
  - [x] 2.1 Write `src/runs/validate.ts`
    - `looksLikeRun(value)`: true exactly for a non-null, non-array object owning both `schemaVersion` and `trace`; never throws
    - `validateRunReport(value)`: the 11 rules from the design's Data Models section, in order, returning the value unchanged on success or `invalid_run` with `field` set to the dotted path of the first failing rule and a fixed message. It checks the persona `phoneNumber` with the Engine's `isSyntheticMsisdn`, rejects a `target.mode` other than `broken` or `fixed` (including `null`), and rejects `hauntings`/`whispers` counts that differ from the Verdicts. Never echoes a value from the file, never throws, never logs
    - `validatePbtResults(value)`: the `PbtResults` shape or `null`, ignoring extra fields
    - Export the `PbtProperty` and `PbtResults` types here
    - _Requirements: 3.4, 3.5, 3.6, 3.8, 6.7_
  - [x] 2.2 Write `src/runs/load.ts` and `src/runs/sources.ts`
    - `load.ts`: the `LoadedRun`, `LoadIssue` and `RunLibrary` types, `loadLibrary(modules)` and `loadPbt` as in the design's algorithm. Sort keys by UTF-16 code unit order (never `localeCompare`); ignore non-run eval JSON silently; list invalid run-shaped files as `invalid field: <path>`, rejected loaders as `could not be loaded` and a malformed PBT file as `invalid PBT results`; use eval runs only when at least one is valid, else fixtures only, else `none`. Never rejects
    - `sources.ts`: `ModuleMap` and the three lazy `import.meta.glob` calls from the design (`eval/**/*.json` minus `node_modules`, `package.json` and `tsconfig*.json`; `./fixtures/*.json`; `apps/haunted-bank/results/pbt-broken-mode.json`), all with `import: "default"`. No other file in `src/` calls `import.meta.glob`, and tests never import this file
    - _Requirements: 2.4, 3.1, 3.2, 3.3, 3.4, 3.5, 3.7, 3.8, 3.9, 6.7_
  - [x] 2.3 Write the fixture generator in `src/testing/fixtures.ts`
    - `FixtureSpec`, `FIXTURE_SPECS` (`broken-mama-ngozi.json` and `fixed-mama-ngozi.json`, persona `mama-ngozi`, seed 2) and `generateFixtureRuns()`
    - Compose the pipeline the way `apps/cli/src/cli.ts` does: `loadPersonas()` from `@ghost-callers/callers/personas`, `personaPhoneConfig(persona, { seed, serviceCode: "*919#" })`, `runVisit`, a ledger snapshot of every debit the visit added, `collectEvidence`, `draftReport`, `applyGuard`, `buildReport`, with target `{ serviceCode: "*919#", url: "http://localhost:8787/ussd", mode }`
    - Engine-backed `Gateway`: `send` calls `handleUssdStep` with the mode, `DEFAULT_BANK_CONFIG`, the request's phone number, session id and `text`, an in-memory clock and the kept ledger; it advances the clock by `serverDelayMs` and answers with `formatReply(reply)` as a 200 `text/plain` body and `serverMs: serverDelayMs`. No socket, no sleeping, no timers
    - Scripted `LlmClient`: detect the report turn and the current screen the way `apps/cli/src/cli.test.ts` does. Decision turns answer from a screen-keyword table holding the design's Mama Ngozi Pidgin thoughts (no thought contains the PIN). The report turn files one Complaint per `E<n> <kind>:` evidence line, plus `The words for this menu no clear to me.` with no citation in both modes, plus one Complaint citing `E99` in broken mode
    - Use synthetic data only and no `process.env`. Import the Haunted_Bank only through `/engine`. If seed 2 drops a step in either run, use the lowest seed from 1 to 50 with no dropped step in both runs, set it in `FIXTURE_SPECS` and note it for the task 9 journal entry
    - _Requirements: 2.6, 4.1, 4.2, 4.3, 4.4, 4.7_
  - [x] 2.4 Write the fixture writer and drift check in `src/runs/fixtures.test.ts`, then generate the fixtures
    - In `--mode web-fixtures` (`it.runIf(import.meta.env.MODE === "web-fixtures")`), write each generated report to `src/runs/fixtures/<file>` as two-space JSON with a trailing newline
    - Otherwise, regenerate and deep-compare each report with its committed file, failing with a message naming the file. Assert every MSISDN-shaped string in both files is in the Synthetic_Range and no Step_Record is dropped; the broken run ends with a `tombstone` and holds at least one Haunting and one Whisper; the fixed run reached its Goal, ends `exorcised` and holds no Haunting
    - Run `pnpm --filter @ghost-callers/web fixtures`, then `pnpm vitest run apps/web/src/runs/fixtures.test.ts`, and commit the two JSON files with the generator
    - **Property 13: Fixtures are real pipeline output**
    - **Validates: Requirements 4.1, 4.2, 4.5, 4.6, 4.7, 4.8, 4.9**
  - [x] 2.5 Write the loader test in `src/runs/load.test.ts`
    - Use hand-built module maps whose loaders return the committed fixture JSON (read with `node:fs`), a scores object, an invalid run-shaped file, a run with a non-synthetic phone number, a run whose `hauntings` count disagrees with its Verdicts, a run with `target.mode: null`, a rejecting loader, and valid, malformed and missing PBT files
    - Check: one valid eval run gives `source: "eval"` and no fixture run; only a scores file under `eval/` gives `source: "fixture"` with no skip entry; each invalid file is skipped with its `invalid field: <path>` reason; a rejecting loader gives `could not be loaded` while the others still load; a malformed PBT file gives `pbt: null` and `invalid PBT results`; no reason contains a value from its file; both committed fixtures load with zero skips; inserting the map entries in a different order gives the same library
    - **Property 6: Eval runs replace fixtures and nothing is dropped silently**
    - **Validates: Requirements 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8, 3.9, 6.7**

- [x] 3. Exorcism Diff banner and PBT matrix
  - Suggested commit: `feat(web): show the Exorcism Diff and the PBT vs. Ghost Callers matrix`
  - [x] 3.1 Write `src/runs/stats.ts`
    - The `RunFacts`, `ModeStats`, `ExorcismDiff`, `CatchStatus`, `MatrixRow` and `MatrixView` types, and `runFacts`, `exorcismDiff`, `formatModeStats` and `pbtMatrix` as in the design's algorithms
    - `formatModeStats`: singular nouns for a count of 1, `· <n> runs` when runs outnumber callers, `double debits not measured` when `doubleDebits` is `null`, `· <n> inconclusive` only above 0. Every number comes from `stats`, none is a literal
    - `pbtMatrix`: rows exactly `PLANTED_BUGS` in order; only Haunting Verdicts count as caught; `measuredRuns` kept separately
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.2, 6.3, 6.4, 6.5, 6.6, 6.8_
  - [x] 3.2 Write `src/Banner.tsx` and `src/PbtMatrix.tsx`, and load the library in `App.tsx`
    - `App.tsx`: call `loadLibrary` with the three `sources.ts` maps on start and show `Loading runs…` until it resolves; compute facts, the diff and the matrix once with `useMemo`
    - `Banner.tsx`: one `formatModeStats` line per Bank_Mode with runs, shown before any replay; the source line `Numbers from N committed eval runs.` or `Numbers from N bundled sample runs (synthetic). Committed eval runs replace them automatically.`; `No runs loaded.` when the Run_Source is `none` (the Replay_Tab placeholder shows the same line, the Dial_Tab placeholder stays available); `K files were skipped` with a `<details>` list of paths and reasons
    - `PbtMatrix.tsx`: a `<details>` titled `PBT vs. Ghost Callers`, collapsed on open; one row per bug with `#id kind`, summary, the PBT cell (`caught by property N: <title>`, `not caught`, `not recorded`) and the Ghost Callers cell (`proven in r of b broken runs`, `measured in m runs, never proven`, `not caught`, `no broken runs`); the two footer lines from `MatrixView`. Pass and fail results only, no timing claim
    - _Requirements: 3.1, 3.10, 3.11, 3.12, 3.13, 5.1, 5.2, 6.1, 6.3, 6.4, 6.5, 6.6, 6.7, 6.8_
  - [x] 3.3 Write example tests in `src/runs/stats.test.ts`
    - `runFacts` on both committed fixtures matches the fields of each report (mode, persona id, haunting kinds per Haunting Verdict, measured kinds, `ledgerMeasured`, `transferAttempted`, `goalReached`, `inconclusive`)
    - `formatModeStats` strings: singular `1 caller` and `1 proven haunting`, plurals, `double debits not measured`, the `· <n> runs` suffix and the `· <n> inconclusive` suffix
    - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6_
  - [x] 3.4 Write property test for the Exorcism Diff numbers
    - Create `src/testing/arbitraries.ts` with `runFactsArb` (mode, persona id from a pool of four, 0 to 6 hauntings with 1 to 2 kinds each from the ten Evidence_Kinds, measured kinds as a superset, 0 to 2 double charges, booleans for the rest)
    - In `src/runs/stats.test.ts`, `fc.assert(..., { seed: 919, numRuns: 100 })` tagged `// Feature: brick-phone-ui, Property 1: Exorcism Diff numbers are sums over that mode's runs`: each mode's stats are `null` exactly when it has no facts, otherwise the counts and sums from the design; shuffling the list changes nothing; adding facts of the other mode leaves the stats unchanged
    - **Property 1: Exorcism Diff numbers are sums over that mode's runs**
    - **Validates: Requirements 5.1, 5.3, 5.4, 5.7**
  - [x] 3.5 Write property test for the PBT matrix rows
    - Add `pbtResultsArb` to `src/testing/arbitraries.ts`: `null`, or results over a random subset of the eight planted kinds with random pass/fail, the rest split between `notCaughtByPbt` and absent
    - In `src/runs/stats.test.ts`, seed 919, 100 runs, tagged `// Feature: brick-phone-ui, Property 2: Matrix rows follow PLANTED_BUGS and the recorded results`: rows equal `PLANTED_BUGS` in order; the PBT status is `caught` exactly when a property for the kind failed on the broken bank and `unknown` when the results are `null`; the Ghost Callers status is `caught` exactly when a broken-mode Haunting carries the kind and `unknown` with no broken runs; `measuredRuns ≥ provenRuns`; `pbtCaught` and `ghostCaught` count the `caught` rows
    - **Property 2: Matrix rows follow PLANTED_BUGS and the recorded results**
    - **Validates: Requirements 6.2, 6.3, 6.4, 6.5, 6.6, 6.7**
  - [x] 3.6 Checkpoint: data layer
    - Run `pnpm typecheck` and `pnpm vitest run apps/web`, and make sure both pass. Ask the user if questions arise.

- [x] 4. Sound
  - Suggested commit: `feat(web): synthesize DTMF and phone cues with the Web Audio API`
  - [x] 4.1 Write `src/audio/dtmf.ts` and `src/audio/sound.ts`
    - `dtmf.ts`: `DtmfKey`, `DTMF_ROWS` (697, 770, 852, 941), `DTMF_COLS` (1209, 1336, 1477), `DTMF_FREQUENCIES` for the twelve keys, `isDtmfKey`
    - `sound.ts`: `Cue`, `AudioContextLike`, `SoundEngine`, `createSoundEngine(createContext, config)` as in the design's algorithm (the factory runs only inside `unlock()`, at most once; `resume()` when suspended; a throwing factory sets `available` to false and stays silent; `play` creates no node while locked, unavailable or muted; `setMuted(true)` and `stopAll()` stop the sustained flatline), and `browserAudioContext`
    - Synthesis through one master gain at `config.gain` with 5 ms attack and release: `dtmf` as two summed sines, `click` as one short sine at `clickHz`, `static` as a white-noise buffer (built once at unlock) through a band-pass `BiquadFilter`, `flatline` as a sustained sine, `chime` as rising notes from `chimeHz`. No audio samples
    - Export a pure `pressCues(keys, masked)` that `Phone.tsx` will use: one `dtmf` Cue per DTMF key when not masked, one `click` Cue per character when masked
    - _Requirements: 11.7, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 16.2_
  - [x] 4.2 Write `src/audio/SoundContext.tsx` and add the mute toggle to `App.tsx`
    - One engine per page from `createSoundEngine(browserAudioContext, UI_CONFIG.audio)`, a React context, and `withGesture(handler)`, which calls `sound.unlock()` before the wrapped handler. No effect calls `unlock()`
    - `App.tsx`: wrap the page in the provider; add a mute toggle with `aria-pressed`, disabled with a `title` tooltip when `sound.available` is false; call `sound.stopAll()` on mute and on every tab change
    - _Requirements: 14.3, 14.5, 14.6, 14.7_
  - [x] 4.3 Write the DTMF and masked-key tests in `src/audio/audio.test.ts`
    - `DTMF_FREQUENCIES` has exactly the twelve keys; each maps to its keypad row and column frequency, so `1` is 697 + 1209, `0` is 941 + 1336, `*` is 941 + 1209 and `#` is 941 + 1477; `isDtmfKey` is true for exactly those keys
    - `pressCues`: unmasked keys give their `dtmf` Cues in order; a masked press gives one `click` Cue per character and no `dtmf` Cue
    - With an unlocked fake factory, a `dtmf` Cue creates two oscillators at the key's frequencies
    - **Property 9: DTMF follows ITU-T Q.23**
    - **Validates: Requirements 11.7, 14.1, 16.2**
  - [x] 4.4 Write the AudioContext gating and mute tests in `src/audio/audio.test.ts`
    - With a counting fake `AudioContextLike` factory: no context before `unlock()`; `play` before `unlock()` creates no node; repeated `unlock()` calls create one context and call `resume()` while it is suspended; muted, `play` creates no node; `setMuted(true)` stops a running flatline; a throwing factory leaves `available === false`, and later `unlock()` and `play` calls stay silent without throwing
    - **Property 10: Sound waits for a gesture and obeys mute**
    - **Validates: Requirements 14.3, 14.4, 14.5, 14.6, 14.7**

- [x] 5. Phone: LCD, signal bars, Session Pulse and keypad
  - Suggested commit: `feat(web): draw the brick phone LCD, signal bars and Session Pulse`
  - [x] 5.1 Write `src/phone/lcd.ts` and `src/phone/signal.ts`
    - `lcd.ts`: `LcdLayout`, `lcdLayout(human, defaults)` (from `largeTextMode` when present, else the UI_Config defaults, with no per-persona branch), `wrapLines(text, width)` mirroring the Phone_Package's `pageCount` rule, `pageLines(lines, linesPerPage, page)` with the page clamped
    - `signal.ts`: `signalBars(record, network, maxBars)` as in the design: 0 for a dropped record, full bars at or below the latency, 1 bar at latency plus jitter, never more bars for a longer network time
    - _Requirements: 11.2, 11.3, 11.4, 13.1, 13.2_
  - [x] 5.2 Write `src/phone/Phone.tsx`
    - `PhoneKey`, `KeyPress` and `PhoneProps` from the design. Set `--lcd-chars` and `--lcd-lines` from the layout so one line holds `charsPerLine` characters; render pre-wrapped lines with `white-space: pre`; show `page i/n` in ink when there is more than one page, flipping every `autoPageMs` when set and paging on ▲/▼ otherwise
    - Signal bars, and the Session Pulse: remaining seconds, the `(assumed)` label when `pulse.assumed`, a beating, resting or flatline heartbeat, and the drain bar with `pulseTransitionMs`. When `dead`, a stepped `clip-path` fade of the ink layer (no opacity); when `stamp` is set, the stamp drawn in ink. Only `#9BBC0F` and `#0F380F` inside the LCD
    - Keypad: 3 × 4 keys, Call, Clear, End, ▲ and ▼, each with an `aria-label`. For each new `press.id`, light its keys in turn for `keyGapMs` and play `pressCues` through the sound context; a masked press lights the keypad frame and no digit key. In interactive mode, buttons and physical keys (`0`-`9`, `*`, `#`, Enter = Call, Backspace = Clear, Escape = End, arrows = scroll) go through `withGesture`, light the key, play its tone and call `onKey`
    - The LCD text region has `role="status"` and `aria-live="polite"`. Add the chassis, keypad, LCD and animation rules to `src/styles.css`
    - _Requirements: 9.3, 11.1, 11.4, 11.5, 11.6, 11.7, 11.8, 13.4, 13.5, 13.6, 15.12, 16.2_
  - [x] 5.3 Write LCD layout example tests in `src/phone/lcd.test.ts`
    - `lcdLayout` with and without `largeTextMode`; the design's Chidi example (`charsPerLine` 12 wraps `Enter recipient account number (10 digits)\n0. Back` into the six listed lines, 2 pages at 4 lines per page); `pageLines` clamps pages below 0 and past the end
    - _Requirements: 11.2, 11.3, 11.4_
  - [x] 5.4 Write property test for LCD line wrapping
    - Add `lcdTextArb` to `src/testing/arbitraries.ts`: words of 1 to 40 letters and digits (some longer than the width), joined by 1 to 3 spaces, lines joined by `\n`, plus widths 1 to 30 and page heights 1 to 10
    - In `src/phone/lcd.test.ts`, seed 919, 100 runs, tagged `// Feature: brick-phone-ui, Property 5: LCD pages agree with the simulator`: every line fits the width; the non-space, non-newline characters keep their order; `max(ceil(lines / linesPerPage), 1)` equals `pageCount` from `@ghost-callers/phone`
    - **Property 5: LCD pages agree with the simulator**
    - **Validates: Requirements 11.3**
  - [x] 5.5 Write signal-bar tests in `src/phone/lcd.test.ts`
    - `signalBars` returns 0 for a dropped record and 1 to `maxBars` otherwise; full bars at and below the latency; 1 bar at `latencyMs + jitterMs`; never more bars for a larger `networkMs` on the same profile; full bars when `jitterMs` is 0. The `static` Cue half of this property is checked in task 6.5
    - **Property 8: Signal bars show drops**
    - **Validates: Requirements 13.1, 13.2**

- [x] 6. Replay
  - Suggested commit: `feat(web): replay recorded visits beat by beat with the thought panel`
  - [x] 6.1 Write `src/text.ts`, `src/replay/timeline.ts` and `src/replay/player.ts`
    - `text.ts`: `maskFor(trace)` (`pinMask` bound to the `pin` fact), `uiNaira` (`₦5,000` form, normalized like the Report_Package's `nairaAmount`), `STATUS_LABELS` (`LINE DROPPED`, `SESSION EXPIRED`, `SERVICE ERROR`) and `statusLabel`
    - `timeline.ts`: `Beat`, `buildTimeline(trace, serviceCode)` (a type Beat then a show Beat per step; the service code and Call for dial and redial, the recorded input otherwise) and `beatDurationMs` as in the design (key time at least `minBeatMs` plus scaled network and server time capped at `maxBeatMs`; show Beats from the next step's reading and typing time, clamped; `endBeatMs` for the last)
    - `player.ts`: `PlayerStatus`, `PlayerState`, `PlayerEvent`, `initialPlayer` and `playerReducer` as in the design's algorithm
    - _Requirements: 7.5, 7.7, 7.8, 7.9, 7.10, 7.11, 8.1, 8.2, 8.3, 8.4, 16.1_
  - [x] 6.2 Write `src/replay/frame.ts`
    - `LcdView`, `PulseView`, `ThoughtLine`, `ReplayFrame`, `frameAt`, `cuesFor` and `maskEnding` as in the design's algorithm: every run-derived string masked; `press.masked` true exactly when masking changed the keys; status labels for reply-less records; lifetime from `resolveConfig(report.phoneConfig.protocol)` with the default on an invalid config, labelled assumed from `PROTOCOL_CONFIG_METADATA.assumptions`; thoughts in step order plus the final `hang up` thought on the last Beat; `ending`, `dead` and `stamp` only on the last Beat
    - `cuesFor`: `static` when bars fall, `flatline` when the pulse first flatlines, `chime` when the stamp first appears
    - _Requirements: 8.4, 8.5, 8.6, 8.7, 9.1, 9.2, 9.4, 13.3, 13.4, 13.5, 13.6, 13.7, 16.1, 16.2_
  - [x] 6.3 Write `src/ReplayTab.tsx` and show it in `App.tsx`
    - Selection state `{ mode, personaId, runIndex }`: Broken/Fixed toggle set to Broken on open; callers are the distinct personas of the selected mode's runs, ordered by phone number then persona id and labelled with the stored persona name; a `Run i/n` selector only when the caller has more than one run in the mode; switching mode keeps the caller when it has a run there, else picks the first
    - Memoize the timeline per run; keep the player in `useReducer`; dispatch `load`, call `sound.stopAll()` and clear the LCD on every selection change. Play/Pause toggle, Step and `1x`/`2x` buttons wrapped with `withGesture`. Own the only replay timer: one `setTimeout(beatDurationMs(...) / speed)` per Beat while playing, cleared on cursor, status, speed or run change
    - Pass the frame to `Phone` (layout from `lcdLayout(report.phoneConfig.human, UI_CONFIG.lcd)`, `autoPageMs = pageFlipMs / speed`, a new `press.id` per type Beat) and play `cuesFor(previous, frame)` through the sound engine
    - Thought_Panel: one line per `ThoughtLine` with the keys label and the masked thought, `lang` set to `persona.voice.languages[0]`. Show `No runs loaded.` when the Run_Source is `none`
    - _Requirements: 3.12, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 7.8, 7.9, 7.10, 7.11, 8.5, 8.6, 8.7, 9.2, 9.4, 11.2, 11.5, 13.3, 14.6_
  - [x] 6.4 Write timeline and ending tests in `src/replay/replay.test.ts`
    - For both committed fixtures: `buildTimeline` gives two Beats per step in `type`, `show` order with `stepIndex = ⌊index / 2⌋`; `beatDurationMs` stays within the design's bounds, and a slower recorded reply gives a longer type Beat
    - The frame at the last Beat lists every non-empty recorded thought exactly once in step order; only the last frame carries the run's `ending`; the broken run's last frame has `dead` true and a flatline pulse; the fixed run's has `stamp === "LINE EXORCISED · 0 HAUNTINGS"`; across the whole replay `cuesFor` emits `flatline` once at the tombstone and `chime` once at the stamp
    - **Property 7: The timeline covers every step once**
    - **Validates: Requirements 8.1, 8.2, 8.3, 8.5, 9.1, 9.2, 9.4**
  - [x] 6.5 Write Session Pulse, status and static-cue tests in `src/replay/replay.test.ts`
    - Session Pulse: `remainingMs` is the lifetime minus the record's `elapsedSessionMs`, clamped to 0 and the lifetime; `assumed` is true; the state is `beating` for `open`, `resting` for `ended` and `flatline` for `dropped`, `expired` and `failed`; an invalid `phoneConfig.protocol` falls back to the default 180 s lifetime
    - On copies of a fixture with one record edited to `dropped`, `expired` or `failed` and no reply, the show Beat's LCD shows `LINE DROPPED`, `SESSION EXPIRED` or `SERVICE ERROR` and 0 bars for the drop
    - `cuesFor` emits `static` exactly when bars fall between two frames (the cue half of Property 8)
    - **Property 8: Signal bars show drops**
    - **Validates: Requirements 8.4, 13.3, 13.4, 13.5, 13.6, 13.7**
  - [x] 6.6 Write property test for the replay player
    - Add `playerScriptArb` to `src/testing/arbitraries.ts`: a length from 0 to 40 and up to 60 events (`load` lengths 0 to 40, speeds from `UI_CONFIG.replay.speeds`)
    - In `src/replay/replay.test.ts`, seed 919, 100 runs, tagged `// Feature: brick-phone-ui, Property 3: The replay player stays in bounds`: the cursor stays in `-1..length - 1`; `idle` exactly at cursor -1; `ended` exactly at the last Beat; `playing` implies the cursor is before the last Beat; `pause` and `speed` never move the cursor; `tick` moves it only while playing; `step` and `tick` move it by at most 1
    - **Property 3: The replay player stays in bounds**
    - **Validates: Requirements 7.5, 7.7, 7.8, 7.9, 7.10, 7.11**
  - [x] 6.7 Write property test for PIN masking in replay frames
    - Add `pinRunArb` to `src/testing/arbitraries.ts`: the broken fixture with a random 4-digit `pin` fact `p`, the PIN step's input set to `p`, and `p` spliced as a standalone digit run into random screen texts, thoughts, inputs, the final thought, Complaint texts, Evidence_Item summaries and Whisper reasons
    - In `src/replay/replay.test.ts`, seed 919, 100 runs, tagged `// Feature: brick-phone-ui, Property 4: The PIN never reaches the screen, the thought panel or a card`: for every cursor, no LCD text, typed keys, press keys or thought line holds `p` as a standalone digit run, and `press.masked` is true on the PIN step's type Beat. Task 7.4 adds the card half
    - **Property 4: The PIN never reaches the screen, the thought panel or a card (frame half)**
    - **Validates: Requirements 8.7, 16.1, 16.2**
  - [x] 6.8 Checkpoint: replay
    - Run `pnpm typecheck` and `pnpm vitest run apps/web`, and make sure both pass. Ask the user if questions arise.

- [x] 7. Report cards
  - Suggested commit: `feat(web): show proven haunting and whisper cards with Copy Bug Receipt`
  - [x] 7.1 Write `src/report/ReportCards.tsx`
    - `ClipboardLike`, `CopyResult` and `copyBugReceipt(haunting, trace, clipboard)`: compute `formatBugReceiptMarkdown(haunting, trace)` once; no clipboard gives `unavailable` with the Markdown; otherwise call `writeText` exactly once and give `copied`, or `failed` with the Markdown when it rejects. Never rejects
    - `HauntingCard`: heading `Proven haunting · <kind>` from the first Evidence_Item, the masked Complaint text, one masked receipt line `<id> <kind>: <summary>` per attached item, and a Copy Bug Receipt button wrapped with `withGesture` that shows `Copied` for `copyFeedbackMs`, or a read-only, pre-selected `<textarea>` with the Markdown on `unavailable` or `failed`
    - `WhisperCard`: class `card--whisper` (grey text meeting WCAG AA contrast, added to `src/styles.css`), heading `Unproven whisper`, the masked Complaint text, `claimed: <kind>` or `claimed: no kind`, and `Set aside: <reason>`
    - `EndingCard`: `tombstone` draws a stone with the masked Epitaph and class `tombstone--rise`; `exorcised` shows the stamp and rest line; `inconclusive` shows its line on a neutral card
    - _Requirements: 9.2, 9.4, 9.5, 10.2, 10.3, 10.4, 10.5, 16.1_
  - [x] 7.2 Wire the cards into `src/ReplayTab.tsx`
    - Show `EndingCard` with the frame's masked Ending on the last Beat only
    - Below it, every Verdict of the selected run with the verdict the run recorded: Proven_Haunting_Cards first, then Unproven_Whisper_Cards, each in Verdict order under a heading with its count; `The caller made no complaints.` when there are no Verdicts. Pass `navigator.clipboard`, which may be undefined
    - _Requirements: 9.1, 9.2, 9.4, 9.5, 10.1, 10.6, 10.7_
  - [x] 7.3 Write card and Copy Bug Receipt tests in `src/report/ReportCards.test.tsx`
    - Render with `renderToStaticMarkup` from `react-dom/server`, for the broken fixture: each `HauntingCard` lists `<id> <kind>: <summary>` for every attached Evidence_Item and a Copy Bug Receipt button; each `WhisperCard` has the `card--whisper` class, its `claimed:` line and `Set aside: <reason>` with the recorded reason; the rendered card count equals the Verdict count
    - `EndingCard` renders the broken fixture's Epitaph, the fixed fixture's stamp and rest line, and `This run was inconclusive. No verdict.` for an inconclusive Ending
    - `copyBugReceipt`: a recording clipboard receives exactly `formatBugReceiptMarkdown(haunting, trace)` once; a missing clipboard gives `unavailable` and a rejecting one gives `failed`, both with the Markdown
    - If JSX in this first `.tsx` test isn't transformed, add `oxc: { jsx: { runtime: "automatic" } }` to the root `vitest.config.ts` and note it for the task 9 journal entry
    - **Property 11: Cards show receipts and reasons**
    - **Validates: Requirements 9.2, 9.4, 9.5, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 18.2**
  - [x] 7.4 Write property test for PIN masking on cards
    - In `src/report/ReportCards.test.tsx`, reuse `pinRunArb` with seed 919 and 100 runs, tagged `// Feature: brick-phone-ui, Property 4: The PIN never reaches the screen, the thought panel or a card`: the static markup of every `HauntingCard`, `WhisperCard` and `EndingCard` for the run holds no standalone `p`
    - **Property 4: The PIN never reaches the screen, the thought panel or a card (card half)**
    - **Validates: Requirements 16.1**

- [x] 8. Dial tab
  - Suggested commit: `feat(web): dial the haunted bank engine in the browser`
  - [x] 8.1 Write `src/dial/dial.ts`
    - `DialState`, `DialEvent`, `initialDial(mode, bank)` (ledger from `seedLedger(bank)`) and `dialReducer(state, event, env)` as in the design's algorithm: the Engine is called only on `send`, with `serializeText` of the session inputs (or `""` on dial); a wrong code gives `Dial *919# to start.`; a `*` in a reply gives `The * key can't be sent in a reply.`; the debit is kept at request time; `reveal` waits until `revealAtMs`; `tick` past `sessionLifetimeMs` closes as `expired` and drops the pending reply; keys are ignored while waiting; `mode` ends the session and keeps the ledger. No clock reads, no side effects
    - _Requirements: 15.1, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9, 15.11_
  - [x] 8.2 Write `src/dial/DialTab.tsx` and show it in `App.tsx`
    - Bind the reducer with `useReducer` and `env = { bank: DEFAULT_BANK_CONFIG, ui: UI_CONFIG }`. Own two timers: a reveal `setTimeout` while a reply is pending, and a `pulseTickMs` interval dispatching `tick` with `performance.now()` while a session is active; clear both on unmount
    - Render `Phone` interactive with full bars, `autoPageMs: null`, `pulseTransitionMs: 0`, the screen exactly as the Engine returned it, the Session Pulse from `DEFAULT_BANK_CONFIG.sessionLifetimeMs` (labelled assumed), the LCD fade and a `flatline` Cue on expiry. Map keys: digits, `*` and `#` to `key`, Call to `send`, Clear to `clear`, End to `hang_up`, ▲/▼ to paging, up to `maxTypedLength`
    - Side panel: how to dial, the Broken/Fixed toggle, the Dial_Phone_Number's balance and debits from the Dial_Ledger in `uiNaira` form, the last reply's server time against `DEFAULT_BANK_CONFIG.replyDeadlineMs`, the notice line, and the hint `Use any 4 digits. Never enter a real PIN.`. No Thought_Panel. Ledger and inputs stay in page memory only
    - _Requirements: 13.6, 15.2, 15.6, 15.7, 15.8, 15.10, 15.11, 15.12, 15.13_
  - [x] 8.3 Write the Dial tab engine test in `src/dial/dial.test.ts`
    - `UI_CONFIG.dial.phoneNumber` passes `isSyntheticMsisdn` and is a caller in `seedLedger(DEFAULT_BANK_CONFIG)`
    - Dial `*919#`, send and reveal: the screen equals `handleUssdStep(...).reply` for the same mode, text and ledger. A wrong code gives only the notice (no session, ledger unchanged). A reply containing `*` is rejected with the notice before the Engine is called
    - Broken mode: the send path goes through bank, branch and account type; the PIN step's reply waits `slowDelayMs × serverDelayScale`; the success screen echoes the PIN. Fixed mode: the screen before the PIN prompt shows the amount and the payee
    - A `tick` past `sessionLifetimeMs` while waiting closes the session as `expired`, drops the pending reply and keeps its debit; keys are ignored while waiting; a mode switch ends the session and keeps the ledger; the Dial invariants hold after each event
    - **Property 14: The Dial tab shows the engine's replies**
    - **Validates: Requirements 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 15.7, 15.8, 15.9**
  - [x] 8.4 Checkpoint: all features
    - Run `pnpm typecheck`, `pnpm vitest run apps/web` and `pnpm --filter @ghost-callers/web build`, and make sure all three pass. Ask the user if questions arise.

- [x] 9. Final checkpoint, bundle acceptance check and journal entry
  - Suggested commit: `docs: log the brick phone UI in the Kiro journal`
  - [x] 9.1 Run the repo-wide checks
    - From the repo root, run `pnpm typecheck`, `pnpm test` and `pnpm build`, and make sure all three pass. Record the test counts for the journal. Ask the user if questions arise.
    - _Requirements: 1.9, 18.1, 18.3_
  - [x] 9.2 Run the bundle acceptance check
    - Run `pnpm --filter @ghost-callers/web build`, then inspect `apps/web/dist/` with PowerShell commands that exit (`Get-ChildItem`, `Select-String`)
    - `dist/assets/` holds the hashed VT323 files (at least `vt323-latin-400-normal-<hash>.woff2`) and the hashed `OFL.txt`; the first child of `<head>` in `dist/index.html` is the CSP meta tag with `default-src 'self'` and `font-src 'self'`
    - No file in `dist/` matches, case-sensitively, `\bhono\b`, `@hono`, `["'`]node:` (a `node:` import specifier, quoted), `data:font`, `fonts.googleapis.com` or `fonts.gstatic.com`. Source maps carry workspace comments (for example `honoured` in `packages/protocol/src/timing.ts`), so `hono` is matched as a whole word. A bare `node:` is not checked: React DOM's selection code contains the object literal `{node:n,offset:t-e}`, which is not a Node import. If any match remains, find its source and ask the user; don't loosen the check
    - _Requirements: 12.2, 17.2, 18.5_
  - [-] 9.3 Add the journal entry to `docs/KIRO_JOURNAL.md`
    - Add a dated `## Day N: YYYY-MM-DD` entry above the template comment at the bottom of the file, with its four headings: Feature Used, What Worked, What Surprised Me, Spec vs Prompting Notes. Include the test counts from 9.1, the fixture seed, whether the root `vitest.config.ts` needed the `oxc` JSX entry, and anything the checks turned up
    - Note that the manual pass in `pnpm --filter @ghost-callers/web dev` is run by a human, not the agent (the dev server doesn't exit). It covers: the banner before Play, both tabs, sound only after the first click, mute, large-text paging if a large-text run exists, reduced motion removing the fade, rise and heartbeat animations, and only the two colours inside the LCD
    - _Requirements: 1.9_

## Notes

- No sub-task is marked optional. The design treats none of its tests as optional, and every test here is on the kept list: the five fast-check properties (1 to 5), the loader test (6), the fixture drift check (13), DTMF, gating, mute and the masked-key click (9, 10), signal bars and Session Pulse (8, 6.5), card rendering and Copy Bug Receipt (11), the Dial tab engine test (14) and the boundary and font test (12). No test category is added beyond the design's Testing Strategy.
- `apps/web` has only `tsconfig.json`, no `tsconfig.build.json`, as the design states and the user confirmed: `vite build` produces the bundle and `tsc` only typechecks.
- `pressCues` (task 4.1) is the pure seam that lets `audio.test.ts` check the masked-key neutral click without a DOM. It implements the design's `Phone` behaviour and adds no feature.
- Property 4 is split into a frame half (6.7) and a card half (7.4), the way the haunted-bank spec split Property 6, because the cards land in task 7. Property 8's `static` cue check sits in 6.5 because `cuesFor` lands in task 6.
- The fixtures are generated and committed in 2.4 before the loader test (2.5) and the replay and card tests read them. Phase 6 eval runs anywhere under `eval/` replace them with no code change.
- Requirement 18.5 asks for no `hono` string anywhere in `dist/`. With `sourcemap: true`, the source maps carry the comment `honoured` from `packages/protocol/src/timing.ts`, so task 9.2 matches `hono` as a whole word.
- Every test runs offline and deterministically: no network, LLM, real `AudioContext`, DOM library or real clock. Use `pnpm vitest run apps/web`, never watch mode.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1"] },
    { "id": 1, "tasks": ["1.2", "1.3"] },
    { "id": 2, "tasks": ["1.4"] },
    { "id": 3, "tasks": ["1.5"] },
    { "id": 4, "tasks": ["2.1", "2.3"] },
    { "id": 5, "tasks": ["2.2", "2.4"] },
    { "id": 6, "tasks": ["2.5", "3.1"] },
    { "id": 7, "tasks": ["3.2", "3.3"] },
    { "id": 8, "tasks": ["3.4"] },
    { "id": 9, "tasks": ["3.5"] },
    { "id": 10, "tasks": ["3.6"] },
    { "id": 11, "tasks": ["4.1"] },
    { "id": 12, "tasks": ["4.2", "4.3", "5.1"] },
    { "id": 13, "tasks": ["4.4", "5.2", "5.3"] },
    { "id": 14, "tasks": ["5.4"] },
    { "id": 15, "tasks": ["5.5", "6.1"] },
    { "id": 16, "tasks": ["6.2"] },
    { "id": 17, "tasks": ["6.3", "6.4"] },
    { "id": 18, "tasks": ["6.5"] },
    { "id": 19, "tasks": ["6.6"] },
    { "id": 20, "tasks": ["6.7"] },
    { "id": 21, "tasks": ["6.8"] },
    { "id": 22, "tasks": ["7.1", "8.1"] },
    { "id": 23, "tasks": ["7.2", "7.3", "8.3"] },
    { "id": 24, "tasks": ["7.4", "8.2"] },
    { "id": 25, "tasks": ["8.4"] },
    { "id": 26, "tasks": ["9.1"] },
    { "id": 27, "tasks": ["9.2"] },
    { "id": 28, "tasks": ["9.3"] }
  ]
}
```
