# Implementation Plan: Web Polish

## Overview

Three top-level tasks, run in order, all inside `apps/web` (`@ghost-callers/web`), in TypeScript with React 19, Vitest and fast-check:

1. The `Load Your Own run.json` feature: config and type changes, the pure parser and phone scan, the browser-only adapter hook, `appendUploaded`, the ReplayTab wiring, a separate upload section in `styles.css`, and its tests.
2. Brick-phone polish: the speaker grille and LCD bezel markup in `Phone.tsx`, then the chassis, grille, bezel scanlines, two-colour LCD and 3D keycaps in `styles.css`.
3. The Exorcism Diff scorecard in `Banner.tsx`, the tombstone, exorcised card and `.lcd__stamp` contrast, the reduced-motion entries, the banner markup test and the final verification gates.

Task 2 starts after task 1's checkpoint, and task 3 starts after task 2's checkpoint. This sequencing keeps two sub-agents from editing `styles.css` at the same time. It also stops one sub-agent's test run from importing a component that another sub-agent is still editing. Inside each task, sub-tasks that touch different files share a wave.

All tests run offline in Node with no DOM library: pure functions plus `renderToStaticMarkup`. Planted out-of-range phone numbers and secret-like strings are assembled from fragments at runtime and never committed as literals.

## Tasks

- [x] 1. Load Your Own run.json
  - [x] 1.1 Add the upload limit to the config and widen `LoadedRun.source`
    - In `apps/web/src/config.ts`, add `readonly upload: { readonly maxBytes: number }` to `UiConfig` and `upload: { maxBytes: 1_048_576 }` inside the `deepFreeze` call for `UI_CONFIG`.
    - In `apps/web/src/runs/load.ts`, widen `LoadedRun.source` to `"eval" | "fixture" | "upload"`. Leave `RunLibrary.source` as `"eval" | "fixture" | "none"`. The loader still assigns only `eval` or `fixture`, and none of its committed-run checks change.
    - _Requirements: 2.1, 2.12, 3.9_

  - [x] 1.2 Implement the pure Upload_Parser and phone scan in `apps/web/src/runs/upload.ts`
    - Export `UploadLimits`, `UploadResult`, `UPLOAD_REASON` (`file is too large`, `not JSON`, `not a run`, `drop one file at a time`, `could not read the file`), `UPLOAD_PHONE_PATTERN` (the `check-no-secrets.mjs` line 13 regex, unanchored), `KNOWN_FIELD_NAMES` (the fixed list in the design), `scanForPhone` and `parseRunFile`, as the design specifies.
    - `parseRunFile(text, size, limits)` checks size, then `JSON.parse` (the reason is `not JSON`, never the parse error text), then `looksLikeRun`, then `validateRunReport` (`invalid field: <field>`, or `invalid field: run` when no field is given), then `scanForPhone` (`non-synthetic phone number in field: <Field_Path>`). It returns the first failure, else `ok(report)`. It never throws.
    - `scanForPhone` walks depth-first in document order. It tests each object key before that key's value and visits array elements by index. Segments are known field names verbatim, `*` for any other key, and numeric indices, so no file value appears in a path.
    - Also export `UPLOAD_OK_MESSAGE = "Uploaded run loaded and selected."` and `uploadErrorMessage(reason)` returning `` `Could not load the file: ${reason}` ``, so the adapter and the tests use the same strings.
    - Imports: only `import type { RunReport } from "@ghost-callers/report"` and `./validate.js`. No DOM, clock, randomness, `process`, `require` or `Buffer`.
    - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 10.1, 10.2_

  - [x] 1.3 Write the required example tests for the parser in `apps/web/src/runs/upload.test.ts`
    - Add `apps/web/src/testing/planted.ts` (test-only and never imported by runtime source). It exports `plantedPhone()`, which builds an out-of-range `+234` number from fragments (for example `"+234" + "7" + "0".repeat(8) + "5"`), and `plantedSecret()`, which builds a key-shaped string from pieces. Neither value appears as a literal in any committed file.
    - **Validation order test:** call `parseRunFile` once for each reason, in order. An oversize size with junk text gives `file is too large`. Unparseable text gives `not JSON`. `{}` gives `not a run`. A run-shaped value that fails `validateRunReport` gives `invalid field: <path>`. A committed fixture (`src/runs/fixtures/broken-mama-ngozi.json`) with `plantedPhone()` spliced into a string value gives `non-synthetic phone number in field: <path>`, and the same number used as an object key under `trace.goal.facts` gives a path ending in `*`. The unmodified fixture gives `ok` with the report. Also assert that the same input returns an equal result on a second call.
    - **No-echo test:** for every reason above, plus `UPLOAD_OK_MESSAGE`, build the shown message with `uploadErrorMessage`. Assert that it contains neither `plantedPhone()`, `plantedSecret()`, nor a planted file name such as `` `${plantedSecret()}-run.json` ``. Plant the secret-like string in string values and object keys of the input too.
    - **Config test:** `UI_CONFIG.upload.maxBytes === 1_048_576`, and a size of exactly `maxBytes` is not rejected as too large.
    - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 2.7, 2.8, 2.9, 2.10, 2.11, 10.6, 10.7, 11.4, 11.6_

  - [x]* 1.4 Write property test for the parser's reason
    - **Property 1: The parser's reason is sound, ordered and leak-free**
    - Add a JSON-value generator to `apps/web/src/testing/arbitraries.ts`. It splices `plantedPhone()` and `plantedSecret()` from `src/testing/planted.ts` into random string values and object keys. In `src/runs/upload.test.ts`, assert that a double call is deterministic, that the reason matches the first failing check in order, and that the reason contains no planted string and is only fixed text plus an optional structural path. Use `fc.assert(..., { seed: 919, numRuns: 100 })` and tag the test `// Feature: web-polish, Property 1`.
    - **Validates: Requirements 2.3, 2.5, 2.7, 2.8, 2.11, 10.7, 11.6**

  - [x]* 1.5 Write property test for the phone scan
    - **Property 2: The phone scan reports the first offender as a structural path only**
    - In `src/runs/upload.test.ts`, reuse the JSON-value generator from 1.4. Assert that `scanForPhone` returns `null` exactly when no string value or key matches `UPLOAD_PHONE_PATTERN`. Otherwise it returns the first match in document order, and every segment is a `KNOWN_FIELD_NAMES` entry, `*` or a numeric index. Tag `// Feature: web-polish, Property 2`.
    - **Validates: Requirements 2.6**

  - [x] 1.6 Implement the browser-only `useFileUpload` hook in `apps/web/src/runs/upload-adapter.ts`
    - This file holds every `FileReader` call and every drag handler. It exposes `status`, `dragActive`, `inputProps` (`type: "file"`, `accept: ".json,application/json"`, `onChange`) and `dropZoneProps` (`onDragEnter`, `onDragOver`, `onDragLeave`, `onDrop`), as the design specifies.
    - Size gate: when `file.size > UI_CONFIG.upload.maxBytes`, skip reading and report `parseRunFile("", file.size, UI_CONFIG.upload)`. Otherwise call `readAsText`, then `parseRunFile(text, file.size, UI_CONFIG.upload)`. `onerror` and `onabort` report `UPLOAD_REASON.unreadable`. Only the size and the text reach the parser.
    - `onDrop` calls `preventDefault`. When more than one file is dropped, it reads none and rejects with `UPLOAD_REASON.manyFiles`. When exactly one is dropped, it uses the same path as a pick. An enter/leave counter drives `dragActive`.
    - Stale-pick guard: a `pickId` ref plus a `mounted` ref. A result applies only when `mounted && id === pickId.current`.
    - `onChange` sets `event.target.value = ""` after each pick, so the same file can be picked again.
    - Status messages come only from `UPLOAD_OK_MESSAGE` and `uploadErrorMessage(reason)`, never from `file.name` or a parsed value. `onAccept(report)` is called only for `ok` results.
    - Touch DOM types only inside event handlers, never at module load or during render. No `process`, `require`, `Buffer` or Node/Hono import.
    - _Requirements: 1.4, 1.5, 1.6, 1.7, 1.8, 1.9, 2.2, 2.9, 2.10, 2.11, 10.1, 10.2_

  - [x] 1.7 Add the pure `appendUploaded` function to `apps/web/src/ReplayTab.tsx`
    - Export `AppendUploadedResult` and `appendUploaded(committed, uploaded, counter, report)`, as the design specifies. The new run is `{ key: \`upload:${counter}\`, source: "upload", report }`, appended after every committed and earlier uploaded run. The selection is resolved through `resolveSelection` from the report's `target.mode`, `persona.id` and the new run's index in `runsFor(merged, mode, personaId)`.
    - The function is pure. It never mutates or copies `committed`, and it uses no state and no clock.
    - _Requirements: 3.1, 3.2, 3.3, 3.6, 3.8, 4.4, 4.5_

  - [x]* 1.8 Write property test for append-and-select
    - **Property 3: Append-and-select points at the new run without touching committed numbers**
    - In `apps/web/src/ReplayTab.test.tsx`, build runs from the two committed fixtures and the existing `asCaller` helper. Vary the mode and the persona, the shapes of the committed and uploaded lists, and the counter. Assert: the key is `upload:<n>` with source `upload`; the run sits after every earlier run; `selectedRun(merged, selection)` is the new run, with matching mode, persona id and run index; a repeat call with `n + 1` appends a distinct second entry; `committed` is unchanged in reference and contents. Tag `// Feature: web-polish, Property 3`.
    - **Validates: Requirements 3.1, 3.2, 3.3, 3.6, 3.8, 4.4, 4.5**

  - [x] 1.9 Wire upload state and UI into the ReplayTab component in `apps/web/src/ReplayTab.tsx`
    - Add `uploaded` (`readonly LoadedRun[]`, starting at `[]`) and `uploadCounter` (starting at `0`) as React state only. Do not write to Web Storage, IndexedDB, cookies or the network.
    - Derive `runs = useMemo(() => [...library.runs, ...uploaded], ...)`, and have `selection`, `run`, `report` and `timeline` read from it.
    - Implement `acceptUpload(report)` as the design specifies: call `appendUploaded` with `uploadCounter + 1`, `engine.stopAll()`, `previous.current = null`, set `uploaded`, `uploadCounter` and `wanted`, then `dispatch({ type: "load", length })`. This resets the player to before the first Beat, as `change` does. Pass it to `useFileUpload`. A rejected file changes no state.
    - Change the empty-state guard to `runs.length === 0`. Render a local `UploadControl` in two places: in the empty state next to `NoRunsNotice`, and inside `.replay__controls`. `UploadControl` is a `<label className="upload">` with the visible text `Load Your Own run.json` around the native input, plus `<p className="upload__status" role="status" aria-live="polite">`.
    - Make `.replay__controls` the Drop_Zone: spread `upload.dropZoneProps` onto it and add the class `is-drop-active` while `upload.dragActive` is true.
    - Map the Run selector over `runsFor(runs, selection.mode, selection.personaId)`. Label upload runs `` `Run ${i + 1}/${runCount} · uploaded` `` and committed runs `` `Run ${i + 1}/${runCount}` ``. Keep the selector hidden when `runCount` is 1.
    - Keep `App.tsx` unchanged. It already keeps `ReplayTab` mounted behind `hidden` and feeds the banner and matrix from `library.runs` only.
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 3.3, 3.4, 3.5, 3.7, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6_

  - [x] 1.10 Add the upload styles as a separate section in `apps/web/src/styles.css`
    - Append one block headed `/* Upload: Load Your Own run.json */` at the end of the file. Do not edit any existing rule.
    - Style `.upload`, `.upload__label`, `.upload__input` and `.upload__status`. Give `.upload__input:focus-visible` a visible outline.
    - Style `.replay__controls.is-drop-active` with a dashed `#0b4f9c` outline and an offset. The dashed shape means the state does not rely on colour alone.
    - Add a Contrast_Comment for each pair: status text `#1d1d1b` on `#d8d6cf` (11.61:1) and drop outline `#0b4f9c` on `#d8d6cf` (5.53:1). No `url()` and no `@import`.
    - _Requirements: 1.2, 1.5, 9.1, 9.2, 9.3, 10.5_

  - [x] 1.11 Write the required ReplayTab markup tests for the upload feature in `apps/web/src/ReplayTab.test.tsx`
    - **Picker test:** with committed runs, the markup contains the label `Load Your Own run.json`, an `<input type="file" accept=".json,application/json"`, and the `aria-live="polite"` status region inside `replay__controls`. With `libraryOf([], "none")`, it shows both `No runs loaded.` and the picker.
    - **Upload-only player test:** a library with source `none` whose `runs` are `appendUploaded([], [], 1, BROKEN).uploaded` renders the player (the `Brick phone` group), not the empty state.
    - **Append-and-select test:** `appendUploaded([MAMA_BROKEN], [], 1, BROKEN)` gives the key `upload:1`, mode `broken`, the persona id from `BROKEN.persona.id` and run index 1. Rendering a library of `[MAMA_BROKEN, ...uploaded]` shows the options `Run 1/2` and `Run 2/2 · uploaded`. A second call with the same report and counter 2 appends `upload:2` as a separate entry, so the selector shows `Run 3/3 · uploaded`.
    - Keep every existing test in this file unchanged.
    - _Requirements: 1.1, 1.2, 1.3, 3.1, 3.2, 3.3, 3.5, 3.6, 4.3, 4.6, 10.6, 11.5_

  - [x] 1.12 Checkpoint: upload feature
    - Run `pnpm vitest run apps/web` and `pnpm --filter @ghost-callers/web typecheck` from the repo root. Ensure all tests pass, ask the user if questions arise.

- [x] 2. Chassis, speaker grille, bezel, two-colour LCD and keycaps
  - [x] 2.1 Add the speaker grille and the LCD bezel wrapper in `apps/web/src/phone/Phone.tsx`
    - Inside `.chassis`, add `<div className="speaker-grille" aria-hidden="true" />` above the screen, and wrap the existing `.lcd` element in `<div className="lcd-bezel">`.
    - Keep every existing role, `aria-label` (including `Brick phone`), the LCD live region, `data-kind`, `lcdStyle` and every class name. Add no state, JavaScript or class toggles for the key press glow.
    - _Requirements: 5.2, 5.3, 5.7, 5.8, 6.3_

  - [x] 2.2 Style the chassis, grille, bezel, LCD and keycaps in `apps/web/src/styles.css`
    - Add the decorative custom properties to `:root`: `--chassis-bevel-hi`, `--chassis-bevel-lo`, `--bezel-bg`, `--bezel-line`, `--grille-dot`, `--key-edge-hi`, `--key-edge-lo` and `--press-ms: 120ms`. Mark them in a comment as decorative and exempt from the 3:1 rule.
    - Remove `border: 3px solid var(--chassis-edge)` from the first `.lcd` rule (around line 105). Extend the later "Phone" `.chassis` and `.lcd` blocks; do not merge the duplicate blocks.
    - `.chassis`: matte slate `var(--chassis-bg)` with a bevelled border and layered outer and inset `box-shadow`, CSS only.
    - `.speaker-grille`: a strip of tiled `radial-gradient` dots in `var(--grille-dot)`, with no `url()`.
    - `.lcd-bezel`: a recessed frame with padding, radius, `var(--bezel-bg)`, an inset shadow and `position: relative`. Its `::before` draws faint `repeating-linear-gradient` scanlines in `var(--bezel-line)` with `pointer-events: none`, confined to the bezel.
    - `.lcd` and every descendant use only `var(--lcd-bg)` and `var(--lcd-ink)`, as flat colours. No gradient, shadow, opacity below 1, blend mode, filter, background image or scanline may appear there. Note the 6.02:1 pair in a Contrast_Comment.
    - `.key`: a raised keycap with a lighter top edge (`--key-edge-hi`) and a darker bottom edge (`--key-edge-lo`), and `transition: box-shadow var(--press-ms), transform var(--press-ms)`.
    - `.key--lit, .key:active`: one shared rule with `translateY(1px)`, an inset face and a `var(--key-lit)` glow ring. Keep `.key:focus-visible` as a `3px solid var(--key-lit)` outline.
    - Add Contrast_Comments for key ink on the resting face (11.61:1), key ink on the lit face (11.34:1) and the focus outline against the chassis (7.21:1).
    - Add no brand, logo, device silhouette or copied keypad layout detail. No `url()` to another origin and no `@import`.
    - _Requirements: 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5, 9.3, 10.5_

  - [x]* 2.3 Write markup and stylesheet tests for the phone polish in `apps/web/src/phone/polish.test.tsx`
    - Render `DialTab` (or `Phone`, using the props `DialTab.test.tsx` already builds) with `renderToStaticMarkup`. Assert that the `Brick phone` group contains a `speaker-grille` with `aria-hidden="true"`, and that a `lcd-bezel` element directly wraps the `lcd` element.
    - Read `src/styles.css` with `node:fs`. For every rule whose selector targets `.lcd` or a `.lcd--`/`.lcd__` class (excluding `.lcd-bezel`), assert that colour values are only `var(--lcd-bg)` or `var(--lcd-ink)`, and that none of these appear: `gradient`, `box-shadow`, `text-shadow`, `filter`, `mix-blend-mode`, `background-image`, or `opacity` below 1. Also assert that the file has no `@import` and no `url(` pointing to `http`.
    - _Requirements: 5.2, 5.3, 5.5, 5.8, 10.5_

  - [x] 2.4 Checkpoint: phone polish
    - Run `pnpm vitest run apps/web` from the repo root. Ensure all tests pass, ask the user if questions arise.

- [x] 3. Exorcism Diff scorecard, endings, reduced motion and verification
  - [x] 3.1 Restructure `apps/web/src/Banner.tsx` into the scorecard
    - Keep the `BannerProps`, `sourceLine`, `NO_RUNS_TEXT`, `NoRunsNotice` and the skipped-files `<details>` as they are.
    - For source `none`, show only the source line. Otherwise render `<div className="scorecard">` holding a `ModePanel` for `diff.broken` and one for `diff.fixed`, each only when not `null`, followed by the source line.
    - `ModePanel` is a `<section className="mode-panel mode-panel--{tone}" aria-label="{LABEL} {serviceCode}">`. Its heading shows the `BROKEN`/`FIXED` label followed by `stats.serviceCode`. It contains a `<dl className="mode-panel__tiles">` with four `StatTile`s: `callers`, `proven hauntings`, `double debits` (`not measured` when null) and `transfers` as `cleared/attempted`.
    - `extraLine(stats)` adds a `mode-panel__note` line with `<runs> runs` when `runs > callers` and `<n> inconclusive` when `inconclusive > 0`.
    - Every number comes from `ModeStats`; none is typed into the markup. Do not change `formatModeStats`, `runs/stats.ts`, `stats.test.ts` or `App.tsx`.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.9, 7.10, 9.4_

  - [x] 3.2 Style the scorecard and the endings in `apps/web/src/styles.css`
    - Add to `:root`: `--accent-broken: #a3152a`, `--accent-fixed: #0b6b3a`, `--stone-face: #2e302c`, `--rest-bg: #e6f2e9`, `--rest-ink: #0a4d2a`.
    - `.scorecard`: a two-column grid that becomes one column under `@media (max-width: 40rem)`.
    - `.mode-panel`: a `var(--page-bg)` face, a 2px `var(--chassis-edge)` border and a thick left accent bar, `--accent-broken` for `.mode-panel--broken` and `--accent-fixed` for `.mode-panel--fixed`. `.stat-tile__value` is large and bold, `.stat-tile__caption` is small, and both use `var(--page-ink)`.
    - `.tombstone`: `background: var(--stone-face); color: var(--page-bg)` with a carved bevel. Keep the `tombstone--rise` animation unchanged.
    - `.card--rest`: `background: var(--rest-bg)` with a `var(--accent-fixed)` left accent bar. `.card__stamp` uses `var(--page-ink)` and `.card__rest` uses `var(--rest-ink)`.
    - `.lcd__stamp`: invert the LCD colours with `background: var(--lcd-ink); color: var(--lcd-bg); border-color: var(--lcd-ink)`. Use no third colour.
    - Add a Contrast_Comment for each pair in the design's table: epitaph 11.70:1, card stamp 14.67:1, rest line 8.65:1, card accent 5.74:1, stat tile 14.82:1, broken accent 6.83:1, fixed accent 5.80:1, panel border 12.9:1 and inverted stamp 6.02:1.
    - Do not change `ReportCards.tsx` text, `aria-label` values or class names. No `url()` and no `@import`.
    - _Requirements: 7.7, 7.8, 8.1, 8.2, 8.3, 8.4, 8.5, 9.1, 9.2, 9.3, 10.5_

  - [x] 3.3 Add the reduced-motion entries to `apps/web/src/styles.css`
    - Inside the existing `@media (prefers-reduced-motion: reduce)` block, add `.key, .key--lit, .key:active { transition: none; }` so the lit and pressed states appear with no transition.
    - Confirm that the block still freezes the LCD fade, the heartbeat, the drain bar and `tombstone--rise` in their end states, and that no animation was added to `.lcd__stamp`, the scorecard or the bezel. If any of these does animate, add a matching `animation: none`/`transition: none` entry.
    - _Requirements: 8.2, 9.5, 9.6, 9.7_

  - [x] 3.4 Write the required Exorcism Diff markup test in `apps/web/src/Banner.test.tsx`
    - Render `Banner` with `renderToStaticMarkup`, using hand-built `ModeStats` values with distinct numbers per field. Assert:
      - Both `mode-panel` sections are present, with `BROKEN` and `FIXED` each followed by its service code.
      - The four Stat_Tile values appear: callers, proven hauntings, double debits (including `not measured` when `doubleDebits` is null) and `cleared/attempted`.
      - The note shows `<runs> runs` and `<n> inconclusive` when triggered and is absent otherwise.
      - Only one panel renders when the other mode is `null`.
      - The source line is present.
      - `No runs loaded.` shows for source `none`.
      - The skipped-files details list renders.
    - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.9, 9.4, 10.6, 11.7_

  - [x] 3.5 Final verification
    - From the repo root, run `pnpm --filter @ghost-callers/web typecheck` and confirm exit code 0.
    - Run `pnpm --filter @ghost-callers/web build`. Confirm exit code 0 and zero warnings in the output, matching the recorded Baseline (vite v8.4.1, no warnings).
    - Run `pnpm vitest run apps/web`. Confirm that the 12 Baseline files still report 216 passed and 1 skipped, that no Baseline test was deleted, skipped or loosened, and that the new upload, ReplayTab and Banner tests pass. Record the new totals.
    - Search the Runtime_Source (`apps/web/src/**/*.{ts,tsx}`, excluding `*.test.ts(x)` and `src/testing/`) for `from "node:`, `"hono`, `@hono/`, `@ghost-callers/haunted-bank"` (the package root, not `/engine`), `\bprocess\b`, `\brequire\(` and `\bBuffer\b`, and expect no matches. Confirm `import.meta.glob` appears only in `src/runs/sources.ts`.
    - Check the LCD rule in `apps/web/src/styles.css`. Every rule whose selector targets `.lcd`, `.lcd--*` or `.lcd__*` (not `.lcd-bezel`) may use only `var(--lcd-bg)` and `var(--lcd-ink)` as colours, with no gradient, shadow, filter, blend mode, background image or opacity below 1. Also confirm the file has no remote `url()` and no `@import`.
    - Run `git diff --stat -- apps/web/build/plugins.ts apps/web/src/App.tsx apps/web/src/runs/stats.ts apps/web/src/runs/stats.test.ts apps/web/src/runs/validate.ts` and expect no changes: the CSP, `App`, `formatModeStats` and the Run_Validator are untouched.
    - Tell the user that no agent here drives a browser, so a human needs to check the visual result in `pnpm --filter @ghost-callers/web dev`: the bevels, grille, bezel scanlines, keycap glow, scorecard, tombstone and exorcised endings, and the reduced-motion setting. Drag-and-drop and the picker also need a human check: pick, drop, re-pick the same file, a multi-file drop, the rejection messages, and a tab switch that keeps the uploaded run.
    - _Requirements: 10.1, 10.2, 10.3, 10.4, 10.5, 11.1, 11.2, 11.3_

## Notes

- Tasks marked with `*` are optional property or extra tests and can be skipped for a faster MVP. The example tests in 1.3 and 1.11 and the banner markup test in 3.4 are required.
- Task 1 puts its CSS in its own `/* Upload */` section at the end of `styles.css`. Tasks 1, 2 and 3 also run in sequence (task 2 after checkpoint 1.12, task 3 after checkpoint 2.4), so the `styles.css` writers (1.10, 2.2, 3.2, 3.3) never share a wave.
- The design builds the messages inside the hook. Sub-task 1.2 adds two small exports to `upload.ts` that the design doesn't list: `UPLOAD_OK_MESSAGE` and `uploadErrorMessage`. The no-echo test (1.3) can then check the exact strings the Upload_Status shows, without a DOM.
- The markup tests in 1.11 pass a library containing `source: "upload"` runs built by `appendUploaded`. This reaches the Run labels and the empty-state guard without needing React state in a static render.
- `src/testing/planted.ts` is a new test-only file for the fragment-built planted values. Runtime source never imports it.
- Each sub-task references granular acceptance criteria for traceability. Property tests check universal properties; example tests check specific cases and the validation order.

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2"] },
    { "id": 1, "tasks": ["1.3", "1.6", "1.7"] },
    { "id": 2, "tasks": ["1.4", "1.9"] },
    { "id": 3, "tasks": ["1.5", "1.10", "1.11"] },
    { "id": 4, "tasks": ["1.8"] },
    { "id": 5, "tasks": ["1.12"] },
    { "id": 6, "tasks": ["2.1", "2.2"] },
    { "id": 7, "tasks": ["2.3"] },
    { "id": 8, "tasks": ["2.4"] },
    { "id": 9, "tasks": ["3.1", "3.2"] },
    { "id": 10, "tasks": ["3.3", "3.4"] },
    { "id": 11, "tasks": ["3.5"] }
  ]
}
```
