# Requirements Document

## Introduction

This spec gives the Web_App (`apps/web`) one new feature and a visual polish pass, without breaking the Baseline.

- **Load Your Own run.json.** A visitor picks or drops one local `.json` file. The Web_App checks its size, parses it, validates it with the existing Run_Validator plus an uploads-only phone check, then appends the run to the Replay_Tab and selects it. Uploaded runs live only in the Replay_Tab's React state for the page session. The Exorcism_Diff and the PBT_Matrix keep counting Committed_Runs only.
- **Brick-phone polish.** A bevelled matte-slate Chassis, a Speaker_Grille, a recessed LCD_Bezel with faint scanlines, and 3D keycaps with a press glow. The screen itself stays flat in the two LCD_Colours.
- **Exorcism Diff scorecard.** Side-by-side Broken and Fixed Mode_Panels with one Stat_Tile per number, built from the existing Mode_Stats.
- **Endings.** Stronger contrast for the Tombstone_Card, the Exorcised_Card and the Exorcised_Stamp, with reduced-motion end states.

The work fits three top-level tasks: (1) the upload feature and its tests, (2) Chassis, LCD_Bezel and keypad polish in `apps/web/src/styles.css` (plus `Phone.tsx` markup where needed), (3) the scorecard, the endings contrast and the verification gates.

Decisions taken in the clarify phase:

- Scanlines sit on the LCD_Bezel only. The LCD is flat `#9BBC0F` and `#0F380F` at 6.0:1, so the current `.lcd` border in `--chassis-edge` moves to the LCD_Bezel or switches to `--lcd-ink`.
- Error and success messages carry no value from the file and no file name. Phone-check paths replace any object key that is not a Known_Field_Name with `*`, because keys are file content too.
- The Upload_Phone_Check reimplements the pattern of `scripts/check-no-secrets.mjs` line 13 inside `apps/web/src`, because the Boundary_Test forbids imports that leave `src`. Committed_Runs keep the Run_Loader's current checks.
- "Crisp dramatic contrast" for the Epitaph and the exorcised stamp line is read as at least 7:1.
- The Mode_Panel keeps the run-count and inconclusive information that `formatModeStats` shows today, as a text line below the tiles.

Out of scope: persisting uploads, uploading to a server, counting uploads in the Exorcism_Diff or PBT_Matrix, any change to the CSP, `formatModeStats`, the Run_Loader or the Engine.

## Glossary

- **Web_App**: the package `@ghost-callers/web` in `apps/web`, the hosted demo.
- **Runtime_Source**: every file under `apps/web/src` that is neither a `*.test.ts`/`*.test.tsx` file nor under `src/testing/`.
- **Boundary_Test**: `apps/web/build/plugins.test.ts`, which scans the Runtime_Source for forbidden imports, Node-only globals and `import.meta.glob` use.
- **Stylesheet**: `apps/web/src/styles.css`.
- **UI_Config**: the frozen `UI_CONFIG` object in `apps/web/src/config.ts`.
- **Upload_Limit**: `UI_CONFIG.upload.maxBytes`, set to `1_048_576`.
- **Replay_Tab**: the `ReplayTab` component in `apps/web/src/ReplayTab.tsx`, shown under the `Watch Ghost Replay` tab.
- **Replay_Controls**: the `.replay__controls` row at the top of the Replay_Tab (the replay header).
- **Replay_Selection**: the Replay_Tab's Bank_Mode, persona id and run index.
- **Replay_Player**: the Replay_Tab's player state (Beat cursor, status, speed).
- **Run_Selector**: the `Run` select in the Replay_Controls, shown when the selected caller has more than one run in the selected Bank_Mode.
- **Bank_Mode**: `broken` or `fixed`.
- **Run_Loader**: `loadLibrary` in `apps/web/src/runs/load.ts`.
- **Run_Library**: the Run_Loader's result. Its `source` is `eval`, `fixture` or `none`.
- **Committed_Run**: a `LoadedRun` in the Run_Library, with `source` `eval` or `fixture`.
- **Uploaded_Run**: a `LoadedRun` with `source` `upload` that the visitor loaded through the Upload_Picker or the Drop_Zone.
- **Upload_Picker**: the visible, labelled `Load Your Own run.json` control backed by `<input type="file" accept=".json,application/json">`.
- **Drop_Zone**: the Replay_Controls used as a drag-and-drop target for one file.
- **Upload_Adapter**: the thin browser-only module that holds every `FileReader` call and drag event handler of the upload feature.
- **Upload_Parser**: the pure functions that take a file size, the Upload_Limit and the file text, and return a Valid_Run or one Upload_Reason.
- **Upload_Reason**: fixed text, optionally followed by a field path, that says why an upload was rejected.
- **Upload_Status**: the `aria-live="polite"` region in the Replay_Tab that shows the last upload's success or error message.
- **Upload_Counter**: the number of uploads accepted so far in the page session; it names Uploaded_Runs `upload:1`, `upload:2`, and so on.
- **Run_Shaped**: a value for which `looksLikeRun` returns true.
- **Run_Validator**: `validateRunReport` in `apps/web/src/runs/validate.ts`.
- **Synthetic_Range**: the phone numbers `+2348000000001` to `+2348000000099` in E.164 form.
- **Upload_Phone_Check**: the uploads-only scan of every string value and every object key anywhere in the parsed value for `+234` followed by 10 digits outside the Synthetic_Range, with the pattern `/\+234(?!80000000(?:0[1-9]|[1-9][0-9])\b)\d{10}\b/` from `scripts/check-no-secrets.mjs` line 13.
- **Known_Field_Name**: a Run_Report field name that the Run_Validator checks by name, held as a fixed list in the Runtime_Source.
- **Field_Path**: a dotted path from the root of the parsed value, with array indexes as numbers and every object key that is not a Known_Field_Name written as `*`, for example `trace.steps.2.screen`.
- **Valid_Run**: a Run_Shaped value that passes the Run_Validator and the Upload_Phone_Check.
- **Phone**: the `Phone` component in `apps/web/src/phone/Phone.tsx`.
- **Chassis**: the Phone's `.chassis` casing.
- **LCD**: the `.lcd` element and every element inside it.
- **LCD_Colours**: `--lcd-bg` `#9BBC0F` and `--lcd-ink` `#0F380F`, 6.0:1.
- **LCD_Bezel**: the recessed frame around the LCD, drawn outside the `.lcd` element.
- **Speaker_Grille**: a decorative row of dots at the top of the Chassis.
- **Key**: a `.key` button of the Phone's keypad.
- **Exorcised_Stamp**: the `.lcd__stamp` element that draws `LINE EXORCISED · 0 HAUNTINGS` on the LCD.
- **Exorcism_Diff**: the `Banner` component in `apps/web/src/Banner.tsx`.
- **Mode_Stats**: the `ModeStats` value from `apps/web/src/runs/stats.ts` for one Bank_Mode.
- **Mode_Panel**: one side of the Exorcism_Diff scorecard, for one Bank_Mode.
- **Stat_Tile**: one number with its caption inside a Mode_Panel.
- **PBT_Matrix**: the `PBT vs. Ghost Callers` table.
- **Tombstone_Card**: the `.tombstone` card that `EndingCard` renders for an Ending of kind `tombstone`, showing the Epitaph.
- **Exorcised_Card**: the `.card--rest` card that `EndingCard` renders for an Ending of kind `exorcised`.
- **Page_Chrome**: every element of the Web_App outside the LCD.
- **Contrast_Comment**: a Stylesheet comment that names a colour pair and its computed WCAG contrast ratio, in the style of the existing `.card--whisper` comment.
- **Reduced_Motion**: the media condition `prefers-reduced-motion: reduce`.
- **Web_Test_Suite**: the tests that `pnpm vitest run apps/web` runs.
- **Baseline**: before this spec, the Web_Test_Suite runs 12 files with 216 passed and 1 skipped, the web typecheck is clean, and the web build (vite v8.4.1) prints no warnings.

## Requirements

### Requirement 1: Upload picker and drop zone

**User Story:** As a USSD developer visiting the demo, I want to load a run.json from my own machine, so that I can replay my own Ghost Callers run in the brick phone without a server.

#### Acceptance Criteria

1. THE Replay_Tab SHALL render the Upload_Picker inside the Replay_Controls with the visible text `Load Your Own run.json`.
2. THE Upload_Picker SHALL be a native `<input type="file" accept=".json,application/json">` that the visitor can reach and operate with the keyboard alone, with a visible focus outline.
3. WHILE the Replay_Tab has zero Committed_Runs and zero Uploaded_Runs, THE Replay_Tab SHALL render the Upload_Picker next to the `No runs loaded.` notice.
4. WHEN the visitor drops exactly one file on the Drop_Zone, THE Upload_Adapter SHALL process the file through the same checks as a picked file.
5. WHILE a file is dragged over the Drop_Zone, THE Drop_Zone SHALL show a visible outline that does not rely on colour alone.
6. IF the visitor drops more than one file at once, THEN THE Upload_Adapter SHALL read none of the files and THE Upload_Status SHALL show the Upload_Reason `drop one file at a time`.
7. THE Upload_Adapter SHALL contain every `FileReader` call and every drag event handler of the upload feature.
8. WHEN the visitor picks or drops a file, THE Upload_Adapter SHALL pass only the file size and the file text to the Upload_Parser.
9. WHEN an upload finishes, THE Upload_Picker SHALL accept the same file again on the next pick.

### Requirement 2: Upload validation and messages

**User Story:** As a visitor, I want a clear reason when my file is rejected, so that I can fix it, and I want the page to repeat nothing from my file.

#### Acceptance Criteria

1. THE UI_Config SHALL hold the Upload_Limit as `upload.maxBytes` with the value `1_048_576`.
2. IF the file size exceeds the Upload_Limit, THEN THE Upload_Adapter SHALL skip reading the file content and THE Upload_Status SHALL show the Upload_Reason `file is too large` from the Upload_Parser's size check.
3. IF the file text is not valid JSON, THEN THE Upload_Parser SHALL return the Upload_Reason `not JSON` without the `JSON.parse` error text.
4. IF the parsed value is not Run_Shaped, THEN THE Upload_Parser SHALL return the Upload_Reason `not a run`.
5. IF the Run_Validator rejects the parsed value, THEN THE Upload_Parser SHALL return the Upload_Reason `invalid field: <path>`, with the Run_Validator's field path, or `run` when the Run_Validator gives none.
6. IF the Upload_Phone_Check finds a match in a string value or an object key, THEN THE Upload_Parser SHALL return the Upload_Reason `non-synthetic phone number in field: <Field_Path>` for the first match in document order.
7. THE Upload_Parser SHALL apply the checks in the order size, JSON, Run_Shaped, Run_Validator, Upload_Phone_Check, and SHALL return the Upload_Reason of the first check that fails.
8. THE Upload_Parser SHALL return the same result for the same file size, Upload_Limit and file text, using no DOM API, network, clock or randomness.
9. WHEN the Upload_Parser rejects a file, THE Upload_Status SHALL announce `Could not load the file: <Upload_Reason>`.
10. WHEN the Upload_Parser accepts a file, THE Upload_Status SHALL announce `Uploaded run loaded and selected.`
11. THE Upload_Status SHALL show messages that contain no value read from the file and no file name.
12. THE Run_Loader SHALL validate Committed_Runs with the same checks as before this spec, without the Upload_Phone_Check.

### Requirement 3: Append and select an uploaded run

**User Story:** As a visitor, I want my uploaded run to start in the player straight away, so that I can press Play without hunting through the selectors.

#### Acceptance Criteria

1. WHEN the Upload_Parser accepts a file, THE Replay_Tab SHALL append one Uploaded_Run after every Committed_Run and every earlier Uploaded_Run.
2. THE Replay_Tab SHALL key each Uploaded_Run `upload:<n>`, where `n` is the Upload_Counter value after it grows by 1 for this accepted upload, so the first key in a page session is `upload:1`.
3. WHEN an Uploaded_Run is appended, THE Replay_Tab SHALL set the Replay_Selection to the run's `report.target.mode`, the run's `report.persona.id`, and the run's index among that caller's runs in that Bank_Mode.
4. WHEN the Replay_Selection moves to an Uploaded_Run, THE Replay_Player SHALL reset to before the first Beat in the same way as a selector change.
5. WHERE the Run_Selector is shown, THE Run_Selector SHALL label each Uploaded_Run option `Run <i>/<n> · uploaded` and each Committed_Run option `Run <i>/<n>`.
6. WHEN the visitor uploads a file whose content equals an earlier upload, THE Replay_Tab SHALL append the file as a new Uploaded_Run with the next Upload_Counter key.
7. IF the Upload_Parser rejects a file, THEN THE Replay_Tab SHALL keep its runs, Upload_Counter and Replay_Selection unchanged.
8. THE Replay_Tab SHALL compute the appended run list and the new Replay_Selection with a pure function of the current runs, the Upload_Counter value and the Valid_Run.
9. THE Web_App SHALL type `LoadedRun.source` as `eval`, `fixture` or `upload`, and SHALL keep `RunLibrary.source` as exactly `eval`, `fixture` or `none`.

### Requirement 4: Session-only uploads and isolation from committed numbers

**User Story:** As a demo judge, I want the headline numbers to come only from committed runs, so that an uploaded file never changes the Exorcism Diff or the matrix.

#### Acceptance Criteria

1. THE Replay_Tab SHALL hold Uploaded_Runs and the Upload_Counter only in its React state, with no write to Web Storage, IndexedDB, cookies or the network.
2. WHILE the Dial tab is showing, THE Web_App SHALL keep the Replay_Tab mounted inside a panel hidden with the `hidden` attribute, so that Uploaded_Runs survive tab switches.
3. WHEN the page loads, THE Replay_Tab SHALL start with zero Uploaded_Runs and the Upload_Counter at 0.
4. THE Exorcism_Diff SHALL compute every number from Committed_Runs only.
5. THE PBT_Matrix SHALL compute every row from Committed_Runs only.
6. WHILE the Replay_Tab has at least one Committed_Run or Uploaded_Run, THE Replay_Tab SHALL render the replay player instead of the empty state.

### Requirement 5: Chassis, speaker grille, bezel and two-colour LCD

**User Story:** As a demo visitor, I want the phone to feel like tactile 2000s hardware, so that the demo makes a strong first impression while the screen stays readable.

#### Acceptance Criteria

1. THE Chassis SHALL show a matte slate casing with a bevelled edge and depth drawn with CSS only.
2. THE Phone SHALL render a Speaker_Grille of dots at the top of the Chassis, marked `aria-hidden="true"`.
3. THE Phone SHALL draw the LCD_Bezel as a recessed frame around the LCD, outside the `.lcd` element.
4. THE LCD_Bezel SHALL carry faint horizontal scanlines drawn with CSS only.
5. THE LCD SHALL use only the two LCD_Colours, as flat colours, for every text, background and border, with no gradient, shadow, opacity below 1, blend mode, filter, background image, scanline or third colour on `.lcd` or any element inside it.
6. THE LCD SHALL keep `--lcd-ink` `#0F380F` on `--lcd-bg` `#9BBC0F` at a contrast of 6.0:1.
7. THE Chassis, LCD_Bezel, Speaker_Grille and keypad SHALL show no handset brand, logo, real device silhouette or copied keypad layout detail.
8. THE Phone SHALL keep its existing roles, `aria-label` values, live region and class names that the Web_Test_Suite reads.

### Requirement 6: Keycaps and press glow

**User Story:** As a demo visitor, I want keys that look physical and glow when pressed, so that each replayed keypress is easy to follow.

#### Acceptance Criteria

1. THE Key SHALL show a raised 3D keycap with a lighter top edge and a darker bottom edge drawn with CSS only.
2. WHILE a Key has the `key--lit` class or the `:active` state, THE Key SHALL show a pressed-in face with a glow in `--key-lit`.
3. THE Stylesheet SHALL drive the press glow from the existing `key--lit` class and `:active` state, with no new JavaScript, class or state in `Phone.tsx`.
4. THE Key SHALL keep `--key-ink` text at a contrast of at least 4.5:1 against both its resting face and its lit face, recorded in a Contrast_Comment.
5. THE Key SHALL keep a focus-visible outline with a contrast of at least 3:1 against the Chassis.

### Requirement 7: Exorcism Diff scorecard

**User Story:** As a demo judge, I want a before-vs-after scorecard at the top of the page, so that I can compare the broken and fixed bank before pressing Play.

#### Acceptance Criteria

1. WHILE the Run_Library has Committed_Runs in both Bank_Modes, THE Exorcism_Diff SHALL show a Broken Mode_Panel and a Fixed Mode_Panel side by side.
2. WHILE the Run_Library has Committed_Runs in only one Bank_Mode, THE Exorcism_Diff SHALL show only that Bank_Mode's Mode_Panel.
3. THE Mode_Panel SHALL show the text label `BROKEN` or `FIXED` followed by the service code from its Mode_Stats.
4. THE Mode_Panel SHALL show four Stat_Tiles from its Mode_Stats: callers, proven hauntings, double debits (`not measured` when `doubleDebits` is null), and transfers as `<cleared>/<attempted>`.
5. WHEN the Mode_Stats `runs` exceeds `callers` or `inconclusive` is above 0, THE Mode_Panel SHALL show the run count or the inconclusive count as a text line below the Stat_Tiles.
6. THE Exorcism_Diff SHALL take every number from Mode_Stats computed from Committed_Runs, with no number written into the markup or the Stylesheet by hand.
7. THE Broken Mode_Panel SHALL use a crimson or amber accent and THE Fixed Mode_Panel SHALL use an emerald accent.
8. WHEN the viewport is narrower than 40rem, THE Exorcism_Diff SHALL stack the Mode_Panels vertically.
9. THE Exorcism_Diff SHALL keep the source line, the `No runs loaded.` text for Run_Library source `none`, and the skipped-files details.
10. THE Web_App SHALL keep `formatModeStats` and its tests unchanged.

### Requirement 8: Tombstone, exorcised card and LCD stamp

**User Story:** As a demo visitor, I want the end of each run to land with drama, so that a dead session and an exorcised line are unmistakable.

#### Acceptance Criteria

1. THE Tombstone_Card SHALL show its Epitaph at a contrast of at least 7:1 against the card face, recorded in a Contrast_Comment.
2. WHEN the Tombstone_Card appears, THE Tombstone_Card SHALL rise into place with the `tombstone--rise` animation.
3. THE Exorcised_Card SHALL show its stamp line at a contrast of at least 7:1 and its rest line at a contrast of at least 4.5:1, with an emerald accent, recorded in a Contrast_Comment.
4. THE Exorcised_Stamp SHALL gain contrast only by inverting the LCD_Colours (`--lcd-bg` text on `--lcd-ink`) or by heavier `--lcd-ink` borders.
5. THE Tombstone_Card and the Exorcised_Card SHALL keep their current text, `aria-label` values and class names.

### Requirement 9: Page chrome contrast and reduced motion

**User Story:** As a visitor with low vision or motion sensitivity, I want every new colour readable and every new motion optional, so that the polish costs me nothing.

#### Acceptance Criteria

1. THE Stylesheet SHALL give every new text/background pair in Page_Chrome a contrast of at least 4.5:1 for normal text and at least 3:1 for large text.
2. THE Stylesheet SHALL give every new non-text boundary that carries meaning, such as a Mode_Panel border or accent bar, a contrast of at least 3:1 against its adjacent background.
3. THE Stylesheet SHALL record every new colour pair and its computed contrast ratio in a Contrast_Comment.
4. THE Web_App SHALL distinguish broken from fixed with text labels in addition to colour.
5. WHILE Reduced_Motion is set, THE Stylesheet SHALL show the Tombstone_Card, the Exorcised_Stamp and every animation added by this spec in its end state with no animation.
6. WHILE Reduced_Motion is set, THE Stylesheet SHALL show the Key's lit and pressed states with no transition.
7. WHILE Reduced_Motion is set, THE Stylesheet SHALL keep the existing end states for the LCD fade, the heartbeat and the drain bar.

### Requirement 10: Browser boundary

**User Story:** As the maintainer, I want the polish to keep the browser bundle free of server code, so that the hosted demo stays static and safe.

#### Acceptance Criteria

1. THE Runtime_Source SHALL import only relative paths inside `apps/web/src` and specifiers on the Boundary_Test's allow-lists.
2. THE Runtime_Source SHALL reference no `process`, `require` or `Buffer` identifier.
3. THE Runtime_Source SHALL call `import.meta.glob` only in `src/runs/sources.ts`.
4. THE Web_App SHALL keep the CSP string in `apps/web/build/plugins.ts` unchanged.
5. THE Stylesheet SHALL contain no `url()` that points to another origin and no `@import` of a remote stylesheet.
6. THE Web_Test_Suite SHALL test the upload feature through the Upload_Parser, the pure append-and-select function and `renderToStaticMarkup` markup, running in Node with no DOM library.
7. THE Web_Test_Suite SHALL build the planted out-of-range phone number and the planted secret-like string at runtime from fragments, so that no committed file contains either as a literal.

### Requirement 11: Verification gates

**User Story:** As the maintainer, I want the polish proven by the same gates as before, so that nothing regresses.

#### Acceptance Criteria

1. WHEN `pnpm --filter @ghost-callers/web typecheck` runs, THE Web_App SHALL typecheck with exit code 0.
2. WHEN `pnpm --filter @ghost-callers/web build` runs, THE Web_App SHALL build with exit code 0 and zero warnings in the output.
3. WHEN `pnpm vitest run apps/web` runs, THE Web_Test_Suite SHALL pass all 216 Baseline tests, keep the 1 Baseline skip, and have no Baseline test deleted, skipped or loosened.
4. THE Web_Test_Suite SHALL include a new test that checks each Upload_Reason in validation order: `file is too large`, `not JSON`, `not a run`, `invalid field: <path>` and `non-synthetic phone number in field: <Field_Path>`.
5. THE Web_Test_Suite SHALL include a new test that checks append-and-select: the `upload:<n>` key, the selected Bank_Mode, persona id and run index, the `· uploaded` option label, and a duplicate upload appended as a new entry.
6. THE Web_Test_Suite SHALL include a new test that checks every upload message contains neither a planted out-of-range phone number, a planted secret-like string nor the file name.
7. THE Web_Test_Suite SHALL include a new markup test of the Exorcism_Diff that checks both Mode_Panels, the `BROKEN` and `FIXED` labels, and the four Stat_Tile values from the given Mode_Stats.
