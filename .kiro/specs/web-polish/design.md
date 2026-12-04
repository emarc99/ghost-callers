# Design Document: Web Polish

## Overview

This spec adds one feature and a visual polish pass to `@ghost-callers/web` (folder `apps/web`), the hosted replay demo, without changing its server-free, login-free, network-free nature or any of its 216 passing Baseline tests.

Three strands of work, each a top-level task:

1. **Load Your Own run.json.** A visitor picks or drops one local `.json` file. A pure parser checks size, parses, confirms the value is run-shaped, runs the existing `validateRunReport`, then runs an uploads-only phone scan. An accepted run is appended to the Replay_Tab's own React state and selected in the player straight away. Uploaded runs never touch the Exorcism Diff or the PBT matrix, and never leave the page (no storage, no network).
2. **Brick-phone polish.** A bevelled matte-slate Chassis, a Speaker_Grille of CSS dots, a recessed LCD_Bezel carrying faint scanlines, and 3D keycaps with a press glow. The LCD stays flat in its two colours.
3. **Exorcism Diff scorecard and dramatic endings.** The banner becomes two side-by-side Mode_Panels of Stat_Tiles. The tombstone, the exorcised card and the LCD stamp gain stronger, measured contrast, and every new motion is turned off under `prefers-reduced-motion`.

The work is deliberately small in blast radius. `App.tsx`, `formatModeStats`, the Run_Loader's checks for committed runs, the CSP, the Engine and the fixture files do not change. New runtime code lives in two new files under `apps/web/src/runs/` plus edits to `ReplayTab.tsx`, `Banner.tsx`, `phone/Phone.tsx`, `config.ts`, `styles.css`, and a one-line type widening in `runs/load.ts`.

### Why these choices

- **A pure parser plus a thin adapter.** All validation logic is a pure function (`parseRunFile`) that takes a size, a limit and the file text and returns a tagged result. Everything that touches the browser (`FileReader`, drag events, the stale-pick guard) sits in one hook. This keeps the testable surface in Node with no DOM library (Requirements 2.8, 10.6) and keeps `process`/`require`/`Buffer` and Node/Hono imports out of the bundle so `build/plugins.test.ts` stays green (Requirement 10.1, 10.2).
- **Reimplement the phone pattern, don't import it.** The uploads-only phone scan walks every string value *and* every object key; `isSyntheticMsisdn` from the engine only tests a whole string and never looks at keys. The Boundary_Test also forbids runtime imports that leave `src`, so the scan reuses the regex from `scripts/check-no-secrets.mjs` line 13 as a local constant (clarify decision, Requirement 2.6). The Run_Validator keeps using `isSyntheticMsisdn` through `runs/validate.ts` for committed runs, unchanged (Requirement 2.12).
- **Session state in the Replay_Tab.** Uploaded runs and the counter live in `ReplayTab` React state only. The banner and the matrix are computed in `App.tsx` from `library.runs` (committed only), so uploads are structurally unable to change the headline numbers (Requirements 4.1, 4.4, 4.5). `App` already keeps `ReplayTab` mounted behind the `hidden` attribute, so the state survives tab switches with no change to `App` (Requirement 4.2).
- **LCD purity by construction.** The current `.lcd` carries `border: 3px solid var(--chassis-edge)`, a third colour inside the screen. The recessed frame moves to a new `.lcd-bezel` wrapper *outside* `.lcd`, and the scanlines live on that wrapper only, so `.lcd` and everything inside it uses nothing but the two flat LCD colours (Requirements 5.3, 5.4, 5.5).

## Glossary

The requirements glossary is authoritative. New implementation names introduced by this design:

- **`parseRunFile`**: the pure Upload_Parser in `runs/upload.ts`.
- **`scanForPhone`**: the pure Upload_Phone_Check in `runs/upload.ts`.
- **`KNOWN_FIELD_NAMES`**: the fixed `ReadonlySet<string>` of Run_Report field names the Run_Validator checks by name, in `runs/upload.ts`.
- **`useFileUpload`**: the browser-only Upload_Adapter hook in `runs/upload-adapter.ts`.
- **`appendUploaded`**: the pure append-and-select function, exported from `ReplayTab.tsx`.
- **`UploadResult`**: the tagged result of `parseRunFile`.
- **Mode_Panel component / Stat_Tile component**: the new presentational pieces in `Banner.tsx`.

## Architecture

### Module map

```
apps/web/src/
  config.ts                 # + upload: { maxBytes: 1_048_576 }
  App.tsx                   # unchanged (banner + matrix still from library.runs only)
  Banner.tsx                # restructured markup: ModePanel + StatTile; keeps sourceLine, NoRunsNotice, skipped details
  ReplayTab.tsx             # + uploaded-runs state, appendUploaded, upload UI wiring, Run option labels
  phone/Phone.tsx           # + speaker grille and .lcd-bezel wrapper around .lcd (classes/roles kept)
  styles.css                # chassis bevel, grille, bezel + scanlines, 3D keycaps, scorecard, endings, reduced motion
  runs/
    load.ts                 # LoadedRun.source widened to "eval" | "fixture" | "upload"
    validate.ts             # unchanged
    upload.ts               # NEW  pure: parseRunFile, scanForPhone, KNOWN_FIELD_NAMES, pattern, reasons
    upload-adapter.ts       # NEW  browser-only hook: useFileUpload (FileReader, drag, size gate, stale-pick guard)
```

### Data flow

```mermaid
flowchart TD
  pick["<input type=file> change / drop on .replay__controls"] --> adapter["useFileUpload (adapter)"]
  adapter -->|size > maxBytes: skip read| parser
  adapter -->|readAsText text| parser["parseRunFile(text, size, UI_CONFIG.upload)"]
  parser -->|ok: report| accept["ReplayTab.acceptUpload(report)"]
  parser -->|reason| status["Upload_Status (aria-live)"]
  accept --> append["appendUploaded(committed, uploaded, n, report)"]
  append --> state["setUploaded / setUploadCounter / setWanted + dispatch load"]
  state --> player["Phone + thought panel play the new run"]

  library["library.runs (committed only)"] --> appFacts["App: runFacts -> exorcismDiff / pbtMatrix"]
  appFacts --> banner["Banner scorecard"]
  appFacts --> matrix["PBT matrix"]
  library --> merged["ReplayTab runs = [...committed, ...uploaded]"]
  state --> merged
  merged --> player
```

The two paths never cross: committed runs feed the banner and matrix; the merged list feeds only the player. Uploaded runs enter the merged list but not `library.runs`.

### Boundary compliance

`runs/upload.ts` imports only `import type { RunReport } from "@ghost-callers/report"` (type-only, allow-listed) and the relative `./validate.js`. `runs/upload-adapter.ts` imports `react` and the relative `./upload.js` and `../config.js`. Neither references `process`, `require`, `Buffer`, `import.meta.glob`, or any Node/Hono specifier. `FileReader`, `DragEvent` and `DataTransfer` are DOM types from the `DOM` lib, not banned identifiers, and are used only inside event-handler closures, never at module load or during render, so `renderToStaticMarkup` runs the component safely.

## Sequence: pick or drop a file

```mermaid
sequenceDiagram
  participant V as Visitor
  participant A as useFileUpload (adapter)
  participant P as parseRunFile (pure)
  participant R as ReplayTab
  V->>A: change event (1 file) or drop
  alt more than one dropped file
    A->>A: read none
    A-->>R: reject "drop one file at a time"
  else exactly one file
    A->>A: pickId += 1 (capture id)
    alt file.size > maxBytes
      A->>P: parseRunFile("", size, cfg)
      P-->>A: reason "file is too large"
    else
      A->>A: FileReader.readAsText(file)
      Note over A: onerror / onabort -> reject "could not read the file"
      A->>P: parseRunFile(text, size, cfg)
      P-->>A: ok(report) | reason
    end
    A->>A: drop result if pickId changed or unmounted
    alt ok(report)
      A-->>R: onAccept(report)
      R->>R: acceptUpload: appendUploaded, set state, dispatch load
      R-->>V: Upload_Status "Uploaded run loaded and selected."
    else reason
      A-->>R: onReject(reason)
      R-->>V: Upload_Status "Could not load the file: <reason>"
    end
    A->>A: input.value = "" (same file re-picks)
  end
```

## Components and Interfaces

### `runs/upload.ts` (pure Upload_Parser and phone scan)

```ts
import type { RunReport } from "@ghost-callers/report";
import { looksLikeRun, validateRunReport } from "./validate.js";

/** The size limit shape the parser needs; satisfied by UI_CONFIG.upload. */
export interface UploadLimits {
  readonly maxBytes: number;
}

export type UploadResult =
  | { readonly ok: true; readonly report: RunReport }
  | { readonly ok: false; readonly reason: string };

/** Fixed Upload_Reason text. No value from the file is ever interpolated. */
export const UPLOAD_REASON = {
  tooLarge: "file is too large",
  notJson: "not JSON",
  notRun: "not a run",
  manyFiles: "drop one file at a time",
  unreadable: "could not read the file",
} as const;

/**
 * check-no-secrets.mjs line 13: +234 then 10 digits, except +2348000000001..099.
 * Unanchored so it finds a match anywhere inside a string or an object key.
 */
export const UPLOAD_PHONE_PATTERN = /\+234(?!80000000(?:0[1-9]|[1-9][0-9])\b)\d{10}\b/;

/** Run_Report field names the Run_Validator reads by name. Everything else in a path becomes `*`. */
export const KNOWN_FIELD_NAMES: ReadonlySet<string>;

/**
 * Walks the parsed value depth-first in document order (object keys in
 * insertion order, each key tested before its value; array elements by index).
 * Returns the Field_Path of the first string value or object key that matches
 * UPLOAD_PHONE_PATTERN, or null. The path uses known field names verbatim,
 * array indices as numbers, and every other object key as `*`, so it carries no
 * value from the file. Pure; never throws.
 */
export function scanForPhone(value: unknown): string | null;

/**
 * Checks in the fixed order size, JSON, Run_Shaped, Run_Validator,
 * Upload_Phone_Check, and returns the first failing reason, else ok(report).
 * Pure: same (text, size, limits) -> same result, with no DOM, network, clock
 * or randomness. Never throws.
 */
export function parseRunFile(text: string, size: number, limits: UploadLimits): UploadResult;
```

`parseRunFile` body:

```ts
export function parseRunFile(text: string, size: number, limits: UploadLimits): UploadResult {
  if (size > limits.maxBytes) return { ok: false, reason: UPLOAD_REASON.tooLarge };
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { ok: false, reason: UPLOAD_REASON.notJson }; // never the JSON.parse message
  }
  if (!looksLikeRun(value)) return { ok: false, reason: UPLOAD_REASON.notRun };
  const checked = validateRunReport(value);
  if (!checked.ok) return { ok: false, reason: `invalid field: ${checked.error.field ?? "run"}` };
  const path = scanForPhone(value);
  if (path !== null) return { ok: false, reason: `non-synthetic phone number in field: ${path}` };
  return { ok: true, report: checked.value };
}
```

`KNOWN_FIELD_NAMES` is the fixed list drawn from `validate.ts`: `schemaVersion`, `persona`, `id`, `name`, `phoneNumber`, `voice`, `languages`, `lens`, `evidenceKinds`, `phoneConfig`, `human`, `readingWpm`, `network`, `latencyMs`, `jitterMs`, `target`, `serviceCode`, `mode`, `trace`, `goal`, `facts`, `steps`, `action`, `kind`, `input`, `thought`, `record`, `stepIndex`, `elapsedSessionMs`, `simulatedReadTypeMs`, `networkMs`, `serverMs`, `sessionId`, `screenText`, `replyKind`, `status`, `dropped`, `finalThought`, `evidence`, `summary`, `verdicts`, `complaint`, `text`, `reason`, `hauntings`, `whispers`, `ledgerDebits`, `recipientAccount`, `amountNaira`, `goalReached`, `ending`, `epitaph`, `stamp`, `restLine`, `line`. Keys the validator does not read by name (for example the arbitrary keys under `trace.goal.facts`, or `target.url`) render as `*`, because they are file content. A path such as `trace.steps.2.record.screenText` keeps its structural names; `trace.goal.facts.*` masks the fact key.

`scanForPhone` pseudocode:

```ts
function walk(node: unknown, path: readonly (string | number)[]): string | null {
  if (typeof node === "string") return UPLOAD_PHONE_PATTERN.test(node) ? join(path) : null;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const hit = walk(node[i], [...path, i]);
      if (hit !== null) return hit;
    }
    return null;
  }
  if (node !== null && typeof node === "object") {
    for (const [k, v] of Object.entries(node)) {        // insertion order
      const seg = KNOWN_FIELD_NAMES.has(k) ? k : "*";
      if (UPLOAD_PHONE_PATTERN.test(k)) return join([...path, seg]); // key tested before its value
      const hit = walk(v, [...path, seg]);
      if (hit !== null) return hit;
    }
  }
  return null; // numbers, booleans, null
}
// join turns segments into a dotted path: ["trace","steps",2,"record","screenText"] -> "trace.steps.2.record.screenText"
```

### `runs/upload-adapter.ts` (browser-only Upload_Adapter hook)

```ts
import { useEffect, useRef, useState } from "react";
import type { ChangeEventHandler, DragEventHandler } from "react";
import type { RunReport } from "@ghost-callers/report";
import { UI_CONFIG } from "../config.js";
import { parseRunFile, UPLOAD_REASON } from "./upload.js";

export interface UploadStatus {
  readonly kind: "idle" | "ok" | "error";
  /** Fixed text only; empty when idle. Never a file name or a file value. */
  readonly message: string;
}

export interface UseFileUpload {
  readonly status: UploadStatus;
  readonly dragActive: boolean;
  /** Spread onto the <input type="file">. */
  readonly inputProps: {
    readonly type: "file";
    readonly accept: ".json,application/json";
    readonly onChange: ChangeEventHandler<HTMLInputElement>;
  };
  /** Spread onto the Drop_Zone (.replay__controls). */
  readonly dropZoneProps: {
    readonly onDragEnter: DragEventHandler;
    readonly onDragOver: DragEventHandler;
    readonly onDragLeave: DragEventHandler;
    readonly onDrop: DragEventHandler;
  };
}

/** onAccept/onReject fire at most once per pick; later or post-unmount reads are dropped. */
export function useFileUpload(onAccept: (report: RunReport) => void): UseFileUpload;
```

Behaviour inside the hook (the only place `FileReader` and drag handlers live, Requirement 1.7):

- **Status.** `const [status, setStatus] = useState<UploadStatus>({ kind: "idle", message: "" })`. Accept sets `{ kind: "ok", message: "Uploaded run loaded and selected." }` (Requirement 2.10). Reject sets `{ kind: "error", message: `Could not load the file: ${reason}` }` (Requirements 2.9, 1.6). No branch ever interpolates `file.name` or any parsed value (Requirement 2.11).
- **Stale-pick guard.** `const pickId = useRef(0)` and `const mounted = useRef(true)` (cleared in a cleanup effect). Each pick/drop does `const id = ++pickId.current`. A `FileReader.onload` applies its result only when `mounted.current && id === pickId.current`, so a newer pick or an unmount discards it.
- **Size gate.** `readOne(file)`: if `file.size > UI_CONFIG.upload.maxBytes`, skip reading entirely and report `parseRunFile("", file.size, UI_CONFIG.upload)` (which returns `file is too large` from its size check, Requirement 2.2). Otherwise construct a `FileReader`, set `onload` to call `parseRunFile(String(reader.result ?? ""), file.size, UI_CONFIG.upload)`, set `onerror`/`onabort` to report `UPLOAD_REASON.unreadable`, then `reader.readAsText(file)`.
- **`onChange`.** Takes `event.target.files?.[0]`; if present, `readOne`; then sets `event.target.value = ""` so the same file fires `change` again next time (Requirement 1.9); passes only `file.size` and the read text to the parser (Requirement 2.8 at the call site; Requirement 1.8).
- **Drag handlers.** A small enter/leave counter drives `dragActive` so the Drop_Zone shows its outline while a file is over it (Requirement 1.5). `onDragOver` calls `event.preventDefault()` to allow a drop. `onDrop`: `event.preventDefault()`, read `event.dataTransfer.files`; if `length > 1`, read none and reject with `UPLOAD_REASON.manyFiles` (Requirement 1.6); if `length === 1`, `readOne(files[0])` (Requirement 1.4); reset `dragActive`.
- **`apply(result)`.** `result.ok ? (onAccept(result.report), setStatus(ok)) : setStatus(error(result.reason))`.

### `ReplayTab.tsx` changes

New exported pure function (next to the other selection helpers; tests import it):

```ts
export interface AppendUploadedResult {
  readonly uploaded: readonly LoadedRun[];
  readonly selection: ReplaySelection;
}

/**
 * Appends one Uploaded_Run after every committed and earlier uploaded run and
 * returns the selection that points at it. `counter` is the Upload_Counter
 * value AFTER it grows by 1 for this upload, so the key is `upload:${counter}`
 * and the first key in a page session is `upload:1`. Pure: no state, no clock.
 */
export function appendUploaded(
  committed: readonly LoadedRun[],
  uploaded: readonly LoadedRun[],
  counter: number,
  report: RunReport,
): AppendUploadedResult {
  const run: LoadedRun = { key: `upload:${counter}`, source: "upload", report };
  const nextUploaded = [...uploaded, run];
  const merged = [...committed, ...nextUploaded];
  const mode: ReplayMode = report.target.mode === "fixed" ? "fixed" : "broken";
  const personaId = report.persona.id;
  const runIndex = runsFor(merged, mode, personaId).findIndex((r) => r === run);
  return { uploaded: nextUploaded, selection: resolveSelection(merged, { mode, personaId, runIndex }) };
}
```

Inside the `ReplayTab` component:

- **State.** `const [uploaded, setUploaded] = useState<readonly LoadedRun[]>([])` and `const [uploadCounter, setUploadCounter] = useState(0)`. Both start empty on mount, so a page load begins with zero Uploaded_Runs and the counter at 0 (Requirement 4.3). They are plain React state with no write to Web Storage, IndexedDB, cookies or the network (Requirement 4.1).
- **Merged list.** `const runs = useMemo(() => [...library.runs, ...uploaded], [library.runs, uploaded])`. `selection`, `run`, `report`, `timeline` continue to derive from `runs`, so the player shows committed and uploaded runs alike.
- **Accept handler.** The adapter's `onAccept` is `acceptUpload`:

  ```ts
  const upload = useFileUpload((report) => acceptUpload(report));

  function acceptUpload(report: RunReport): void {
    const n = uploadCounter + 1;
    const result = appendUploaded(library.runs, uploaded, n, report);
    const merged = [...library.runs, ...result.uploaded];
    const nextRun = selectedRun(merged, result.selection);
    engine.stopAll();
    previous.current = null;
    setUploaded(result.uploaded);
    setUploadCounter(n);
    setWanted(result.selection);
    dispatch({
      type: "load",
      length: nextRun === null ? 0 : buildTimeline(nextRun.report.trace, nextRun.report.target.serviceCode).length,
    });
  }
  ```

  This resets the player to before the first Beat exactly as a selector change does (Requirements 3.3, 3.4). Because the adapter only calls `onAccept` for `ok` results, a rejected file leaves `uploaded`, `uploadCounter`, `wanted` and the player untouched (Requirement 3.7).
- **Empty-state condition.** The guard changes from `library.source === "none" || runs.length === 0` to `runs.length === 0`, so one Uploaded_Run with no committed runs still shows the player (Requirement 4.6). The empty state renders `NoRunsNotice`, the `UploadControl`, the Upload_Status and the matrix (Requirement 1.3).
- **Upload UI.** A small local `UploadControl` renders the visible, labelled picker and the status region, used in both the empty state and the controls row:

  ```tsx
  <label className="upload">
    <span className="upload__label">Load Your Own run.json</span>
    <input className="upload__input" {...upload.inputProps} />
  </label>
  <p className="upload__status" role="status" aria-live="polite">{upload.status.message}</p>
  ```

  In the player view, the picker sits inside `.replay__controls`, and that row is the Drop_Zone: `<div className={`replay__controls${upload.dragActive ? " is-drop-active" : ""}`} {...upload.dropZoneProps}>` (Requirements 1.1, 1.2, 6/Drop_Zone).
- **Run option labels.** The Run selector maps over the caller's runs in the mode so it can mark uploads:

  ```tsx
  const modeRuns = runsFor(runs, selection.mode, selection.personaId);
  // runCount = modeRuns.length; shown only when runCount > 1
  {modeRuns.map((r, i) => (
    <option key={i} value={i}>
      {r.source === "upload" ? `Run ${i + 1}/${runCount} · uploaded` : `Run ${i + 1}/${runCount}`}
    </option>
  ))}
  ```

  Committed runs keep the plain `Run <i>/<n>` label (Requirement 3.5).

`App.tsx` needs no change: it already mounts `ReplayTab` inside a panel toggled with the `hidden` attribute and never unmounts it on a tab switch, so uploaded state survives (Requirement 4.2); and it computes the banner and matrix from `library.runs` only (Requirements 4.4, 4.5).

### `runs/load.ts` type widening

```ts
export interface LoadedRun {
  readonly key: string;
  readonly source: "eval" | "fixture" | "upload";
  readonly report: RunReport;
}
```

`RunLibrary.source` stays `"eval" | "fixture" | "none"` (Requirement 3.9). The loader still only ever assigns `"eval"` or `"fixture"`; `"upload"` is produced only by `appendUploaded`. No committed-run check changes (Requirement 2.12).

### `config.ts` addition

```ts
export interface UiConfig {
  // ...existing fields...
  readonly upload: { readonly maxBytes: number };
}

export const UI_CONFIG: UiConfig = deepFreeze({
  // ...existing...
  upload: { maxBytes: 1_048_576 },
});
```

Requirement 2.1. No existing test enumerates the keys of `UI_CONFIG` or snapshots it (the suite reads named fields such as `UI_CONFIG.audio`, `.dial`, `.replay`), so adding `upload` does not break a config shape or snapshot test.

### `Banner.tsx` scorecard

The props (`source`, `runCount`, `diff`, `skipped`), the exported `sourceLine`, `NO_RUNS_TEXT` and `NoRunsNotice`, and the skipped-files `<details>` all stay. Only the lines that showed `formatModeStats` strings become two Mode_Panels. `formatModeStats` and its tests are untouched (Requirements 7.10, 10).

```tsx
export function Banner({ source, runCount, diff, skipped }: BannerProps) {
  return (
    <section className="banner" aria-label="Exorcism Diff">
      {source === "none" ? (
        <p className="banner__source">{sourceLine(source, runCount)}</p>
      ) : (
        <>
          <div className="scorecard">
            {diff.broken !== null && <ModePanel stats={diff.broken} label="BROKEN" tone="broken" />}
            {diff.fixed !== null && <ModePanel stats={diff.fixed} label="FIXED" tone="fixed" />}
          </div>
          <p className="banner__source">{sourceLine(source, runCount)}</p>
        </>
      )}
      {skipped.length > 0 && (/* unchanged skipped <details> list */)}
    </section>
  );
}

function ModePanel({ stats, label, tone }: { stats: ModeStats; label: "BROKEN" | "FIXED"; tone: "broken" | "fixed" }) {
  const doubleDebits = stats.doubleDebits === null ? "not measured" : String(stats.doubleDebits);
  const transfers = `${stats.transfers.cleared}/${stats.transfers.attempted}`;
  const note = extraLine(stats); // "" unless runs > callers or inconclusive > 0
  return (
    <section className={`mode-panel mode-panel--${tone}`} aria-label={`${label} ${stats.serviceCode}`}>
      <h3 className="mode-panel__title">
        <span className="mode-panel__label">{label}</span> {stats.serviceCode}
      </h3>
      <dl className="mode-panel__tiles">
        <StatTile caption="callers" value={String(stats.callers)} />
        <StatTile caption="proven hauntings" value={String(stats.hauntings)} />
        <StatTile caption="double debits" value={doubleDebits} />
        <StatTile caption="transfers" value={transfers} />
      </dl>
      {note !== "" && <p className="mode-panel__note">{note}</p>}
    </section>
  );
}

function StatTile({ caption, value }: { caption: string; value: string }) {
  return (
    <div className="stat-tile">
      <dt className="stat-tile__caption">{caption}</dt>
      <dd className="stat-tile__value">{value}</dd>
    </div>
  );
}

/** Run-count and inconclusive text, every number from `stats` (Requirement 7.6). */
function extraLine(stats: ModeStats): string {
  const parts: string[] = [];
  if (stats.runs > stats.callers) parts.push(`${stats.runs} runs`);
  if (stats.inconclusive > 0) parts.push(`${stats.inconclusive} inconclusive`);
  return parts.join(" · ");
}
```

- Two modes present → both panels; one mode present → one panel (Requirements 7.1, 7.2); `diff.broken`/`diff.fixed` are `null` exactly when that mode has no committed run.
- Each panel labels `BROKEN`/`FIXED` then its own `serviceCode` (Requirement 7.3) and shows four Stat_Tiles (Requirement 7.4). Every number comes from `ModeStats`; no literal number is written into the markup or CSS (Requirement 7.6).
- `extraLine` reproduces the run-count and inconclusive information `formatModeStats` shows today, as a text line below the tiles (Requirement 7.5, clarify decision).
- The panels sit in a `.scorecard` grid: two columns, stacking to one below `40rem` (Requirement 7.8).
- `tone` drives the crimson (broken) and emerald (fixed) accent in CSS (Requirement 7.7).

No `Banner.test` exists today, so restructuring the markup breaks no Baseline test; a new markup test is added (Requirement 11.7).

### `phone/Phone.tsx` markup

Two additive changes inside the existing `.chassis`; all existing roles, `aria-label` values, the LCD live region and every class the suite reads are kept (Requirement 5.8):

```tsx
<div className="chassis" role="group" aria-label="Brick phone">
  <div className="speaker-grille" aria-hidden="true" />        {/* Requirement 5.2 */}
  <div className="lcd-bezel">                                   {/* Requirements 5.3, 5.4 — frame + scanlines live here */}
    <div className={dead ? "lcd lcd--dead" : "lcd"} style={lcdStyle} data-kind={lcd.kind}>
      {/* ...unchanged LCD contents... */}
    </div>
  </div>
  <div className={frameLit ? "keypad keypad--frame-lit" : "keypad"}>
    {/* ...unchanged keypad... */}
  </div>
</div>
```

No new JavaScript, class toggling or state drives the keycap press glow; it is pure CSS on the existing `.key--lit` class and `:active` state (Requirement 6.3).

### `styles.css`

The sheet currently declares `.chassis` and `.lcd` twice (an early "plain rounded chassis" block and a later "Phone" block). This design **extends the later block** for each and leaves the earlier block in place, except it **removes the `border: 3px solid var(--chassis-edge)` line from the first `.lcd` rule** because that is a third colour inside the screen (Requirement 5.5); the recessed frame moves to `.lcd-bezel`. Merging the duplicate blocks is out of scope and riskier than extending, so the later block is extended.

New custom properties on `:root` (decorative chassis shades are not text and do not carry meaning, so they are exempt from the 3:1 rule; the ones that do carry meaning are in the contrast table):

```css
--accent-broken: #a3152a;   /* crimson */
--accent-fixed:  #0b6b3a;   /* emerald */
--stone-face:    #2e302c;   /* tombstone granite face */
--rest-bg:       #e6f2e9;   /* exorcised card face */
--rest-ink:      #0a4d2a;   /* exorcised rest line */
--chassis-bevel-hi: #5c6259; --chassis-bevel-lo: #1f221e;  /* decorative bevel */
--bezel-bg: #1c1f1b; --bezel-line: #272b26;                /* decorative recess + scanlines */
--grille-dot: #151714;                                     /* decorative grille */
--key-edge-hi: #f7f6f2; --key-edge-lo: #b3b0a8;            /* decorative keycap edges */
--press-ms: 120ms;
```

Selectors:

- **`.chassis`** gains matte depth with layered `box-shadow` (an outer drop shadow plus inset highlight/lowlight using the bevel shades) and a bevelled `border`; the matte slate base stays `var(--chassis-bg)` (Requirement 5.1, CSS only).
- **`.speaker-grille`** is a short full-width strip whose dots are a `radial-gradient(circle, var(--grille-dot) 0 40%, transparent 42%)` tiled with `background-size`/`background-repeat`; no `url()` (Requirements 5.2, 10.5).
- **`.lcd-bezel`** is a recessed frame: `padding` around the LCD, `border-radius`, `background: var(--bezel-bg)`, inset `box-shadow` for the sunk look, `position: relative`. Its `::before` draws the faint scanlines with `repeating-linear-gradient(var(--bezel-line) 0 1px, transparent 1px 3px)` and `pointer-events: none`, confined to the bezel (Requirements 5.3, 5.4). Nothing here touches `.lcd`.
- **`.lcd`** keeps its two-colour fill, `border-radius` and padding; its only border, if any, is `var(--lcd-ink)`. No gradient, shadow, `opacity < 1`, blend mode, filter, background image, scanline or third colour appears on `.lcd` or any descendant (Requirement 5.5). `--lcd-ink` on `--lcd-bg` stays 6.02:1 (Requirement 5.6).
- **`.key`** becomes a 3D keycap: `box-shadow` layers give a lighter top edge (`--key-edge-hi`) and a darker bottom edge (`--key-edge-lo`), with `transition: box-shadow var(--press-ms), transform var(--press-ms)` (Requirement 6.1).
- **`.key--lit, .key:active`** share one pressed-in rule: `transform: translateY(1px)`, inset shadow for the sunk face, and a glow ring in `var(--key-lit)` (Requirement 6.2). `.key:focus-visible` keeps its `3px solid var(--key-lit)` outline (Requirements 6.3, 6.5).
- **`.scorecard`** is `display: grid; grid-template-columns: 1fr 1fr; gap`; `@media (max-width: 40rem) { grid-template-columns: 1fr }` (Requirement 7.8). `.mode-panel` has a `var(--page-bg)` face, a 2px `var(--chassis-edge)` border and a thick left accent bar; `.mode-panel--broken` uses `var(--accent-broken)`, `.mode-panel--fixed` uses `var(--accent-fixed)` (Requirement 7.7). `.stat-tile__value` is large and bold; `.stat-tile__caption` small; both `var(--page-ink)` on the panel face.
- **`.tombstone`** gets `background: var(--stone-face); color: var(--page-bg)` with a carved bevel, so the epitaph reads at 11.70:1 (Requirement 8.1). The `.tombstone--rise` animation is unchanged (Requirement 8.2).
- **`.card--rest`** (Exorcised_Card) gets `background: var(--rest-bg)` and a `var(--accent-fixed)` left accent bar; `.card__stamp` stays `var(--page-ink)` (14.67:1, Requirement 8.3) and `.card__rest` uses `var(--rest-ink)` (8.65:1, Requirement 8.3).
- **`.lcd__stamp`** (Exorcised_Stamp) inverts the two LCD colours: `background: var(--lcd-ink); color: var(--lcd-bg)`, border `var(--lcd-ink)`. Contrast rises by inversion only, no third colour (Requirement 8.4), still 6.02:1.
- **Reduced motion.** The existing `@media (prefers-reduced-motion: reduce)` block already freezes the LCD fade, the heartbeat, the tombstone rise and the drain transition (Requirement 9.7, 8.2 end state). It gains: `.key, .key--lit, .key:active { transition: none }` so the press glow and pressed face show with no transition (Requirements 9.5, 9.6). No animation is added to the stamp or the scorecard, so there is nothing else to freeze.

The classes the Baseline suite asserts (`lcd`, `lcd--dead`, `lcd__*`, `keypad`, `key`, `key--lit`, `tombstone`, `tombstone--rise`, `card--rest`, `card--whisper`, `banner`, `notice`, the ARIA `Brick phone` group) are all kept.

## Data Models

### `UI_CONFIG.upload`

| Field | Type | Value | Source |
|---|---|---|---|
| `upload.maxBytes` | `number` | `1_048_576` | Requirement 2.1 (Upload_Limit) |

### `UploadResult`

| Variant | Fields | When |
|---|---|---|
| success | `ok: true`, `report: RunReport` | all five checks pass |
| failure | `ok: false`, `reason: string` | first failing check; `reason` is fixed text, optionally `: <path>` |

### `LoadedRun.source`

`"eval" | "fixture" | "upload"`. Committed runs: `eval`/`fixture` from the loader. Uploaded runs: `upload` from `appendUploaded`, keyed `upload:<n>`.

## Colour contrast (computed WCAG ratios)

Relative luminance uses the WCAG formula; each ratio below is `(L_light + 0.05) / (L_dark + 0.05)` and is recorded as a Contrast_Comment beside its rule in `styles.css` (Requirements 9.3, and the per-feature records 6.4, 8.1, 8.3). Decorative chassis/bezel/grille/keycap-edge shades carry no meaning and are intentionally low-contrast; they are excluded from the 3:1 rule (Requirement 9.2 applies to meaning-carrying boundaries).

| Role | Foreground | Background | Ratio | Requirement / threshold |
|---|---|---|---|---|
| LCD ink on LCD background | `#0f380f` | `#9bbc0f` | 6.02:1 | 5.6 (keep ≥ 4.5) |
| Exorcised LCD stamp (inverted) | `#9bbc0f` | `#0f380f` | 6.02:1 | 8.4 (invert only) |
| Tombstone epitaph | `#f2f0ea` | `#2e302c` | 11.70:1 | 8.1 (≥ 7) |
| Exorcised card stamp line | `#1d1d1b` | `#e6f2e9` | 14.67:1 | 8.3 (≥ 7) |
| Exorcised card rest line | `#0a4d2a` | `#e6f2e9` | 8.65:1 | 8.3 (≥ 4.5) |
| Exorcised card accent bar | `#0b6b3a` | `#e6f2e9` | 5.74:1 | 8.3 / 9.2 (≥ 3) |
| Stat_Tile value and caption | `#1d1d1b` | `#f2f0ea` | 14.82:1 | 9.1 (≥ 4.5) |
| Broken panel accent bar | `#a3152a` | `#f2f0ea` | 6.83:1 | 7.7 / 9.2 (≥ 3) |
| Fixed panel accent bar | `#0b6b3a` | `#f2f0ea` | 5.80:1 | 7.7 / 9.2 (≥ 3) |
| Mode-panel border | `#262925` | `#f2f0ea` | 12.9:1 | 9.2 (≥ 3) |
| Key ink on resting face | `#1d1d1b` | `#d8d6cf` | 11.61:1 | 6.4 (≥ 4.5) |
| Key ink on lit face | `#1d1d1b` | `#f2d16b` | 11.34:1 | 6.4 (≥ 4.5) |
| Key focus outline vs chassis | `#f2d16b` | `#3b3f3a` | 7.21:1 | 6.5 (≥ 3) |
| Upload status text (controls) | `#1d1d1b` | `#d8d6cf` | 11.61:1 | 9.1 (≥ 4.5) |
| Drop-zone drag outline | `#0b4f9c` | `#d8d6cf` | 5.53:1 | 1.5 (shape + contrast, not colour alone) |

## Error Handling

Every message the upload feature shows is fixed text, optionally followed by a structural path built from known field names, `*` and array indices. No message repeats a value read from the file or the file name (Requirements 2.11, 10.7).

| Scenario | Where | Response | Recovery |
|---|---|---|---|
| File larger than `maxBytes` | adapter size gate + parser | File content never read; status `Could not load the file: file is too large` | Pick a smaller run.json |
| More than one file dropped | adapter `onDrop` | No file read; status `Could not load the file: drop one file at a time` | Drop a single file |
| `FileReader` error/abort | adapter `onerror`/`onabort` | Status `Could not load the file: could not read the file` | Pick again |
| Text is not JSON | `parseRunFile` | Status `Could not load the file: not JSON` (no `JSON.parse` text) | Fix the JSON |
| Not run-shaped | `parseRunFile` via `looksLikeRun` | Status `Could not load the file: not a run` | Export a full run |
| Fails `validateRunReport` | `parseRunFile` | Status `Could not load the file: invalid field: <path>` (`invalid field: run` when no field) | Fix the named field |
| Non-synthetic phone in a value or key | `parseRunFile` via `scanForPhone` | Status `Could not load the file: non-synthetic phone number in field: <Field_Path>` | Use `+2348000000001..099` |
| A newer pick or unmount during a read | adapter stale-pick guard | The older read's result is discarded; no state change | None needed |
| Accepted upload | adapter + `acceptUpload` | Status `Uploaded run loaded and selected.`; run appended and selected; player reset to before the first Beat | Press Play |
| Web Audio or motion disabled | existing engine / reduced-motion CSS | Unaffected: uploads and polish are silent/static as configured | None |

## Correctness Properties

*A property is a characteristic or behavior that should hold true across all valid executions of a system: a formal statement about what the system should do. Properties are the bridge between human-readable specifications and machine-verifiable correctness guarantees.*

The three properties below are fast-check property tests over the pure functions `parseRunFile`, `scanForPhone` and `appendUploaded`. The remaining testable criteria are pinned by example and markup tests (the validation-order enumeration, the scorecard markup, the append-and-select labels, and the preserved Baseline suite), as set out in the Testing Strategy. All planted out-of-range phone numbers and secret-like strings used by these properties are assembled from fragments at runtime, so no committed file contains either as a literal (Requirements 10.7, 11.6).

### Property 1: The parser's reason is sound, ordered and leak-free

For any file text, any file size and the Upload_Limit, `parseRunFile` returns the same result when called twice, and that result is either `ok(report)` or a failure whose reason is the first failing check in the fixed order size → JSON → Run_Shaped → Run_Validator → Upload_Phone_Check; and for any JSON-serialisable value whose string values and object keys include planted out-of-range phone numbers and secret-like strings, the failure reason contains none of those planted strings and no other value or key read from the file, consisting only of fixed text optionally followed by a structural path of known field names, `*` and array indices.

**Validates: Requirements 2.3, 2.5, 2.7, 2.8, 2.11, 10.7, 11.6**

### Property 2: The phone scan reports the first offender as a structural path only

For any JSON-serialisable value, `scanForPhone` returns `null` exactly when no string value and no object key anywhere in the value matches the non-synthetic phone pattern; and when a match exists it returns the path of the first match in document order (object keys in insertion order with each key tested before its value, array elements by index), where every path segment is a known field name, the literal `*` for any other object key, or a numeric array index, so the path carries no value read from the file.

**Validates: Requirements 2.6**

### Property 3: Append-and-select points at the new run without touching committed numbers

For any list of committed runs, any list of earlier uploaded runs, any positive counter `n` and any valid Run_Report, `appendUploaded` returns an uploaded list equal to the earlier list followed by exactly one new run keyed `upload:<n>` with source `upload`; in the merged list `committed ++ uploaded` the new run comes after every committed and earlier uploaded run; the returned selection resolves (through `selectedRun`) to that new run, with its mode equal to the report's `target.mode`, its persona id equal to the report's `persona.id`, and its run index equal to the new run's position among that caller's runs in that mode; calling `appendUploaded` again with the same report and the next counter appends a second, distinct entry; and the committed-runs argument is returned unchanged in reference and contents, so the Exorcism Diff and the PBT matrix (computed elsewhere from committed runs only) cannot shift.

**Validates: Requirements 3.1, 3.2, 3.3, 3.6, 3.8, 4.4, 4.5**

## Testing Strategy

All tests run offline and deterministically from the repo root with `pnpm test` or `pnpm vitest run apps/web`. No test uses a DOM library, a network, a real `FileReader`, a real LLM, a real `AudioContext` or a clock: the upload logic is exercised through the pure `parseRunFile`, `scanForPhone` and `appendUploaded` functions and through `react-dom/server` `renderToStaticMarkup` of `ReplayTab` and `Banner` (Requirement 10.6). The browser-only adapter (`FileReader`, drag events, the stale-pick guard, the input-value reset) is exercised by hand in `pnpm --filter @ghost-callers/web dev`; its branches are thin glue around the pure parser.

### Property-based tests

Property test library: fast-check (root devDependency), `fc.assert(..., { seed: 919, numRuns: 100 })`, each test tagged `// Feature: web-polish, Property N: <title>`. New generators go in `src/testing/arbitraries.ts` (test-only, never imported by runtime source):

- A JSON-value generator (objects, arrays, strings, numbers, booleans, null) used by Properties 1 and 2. For the leak and scan checks it splices a planted out-of-range phone number and a planted secret-like string into random string values and into random object keys. Both literals are built from fragments at runtime (for example `"+234" + "7" + "0".repeat(8) + "5"` for an out-of-range number, and a key-shaped string assembled from pieces) so the `check-no-secrets` hook never sees a non-synthetic MSISDN or a key as a committed literal (Requirements 10.7, 11.6).
- A valid-run generator for Property 3: it reuses the two committed fixtures and the `asCaller` helper from `ReplayTab.test.tsx` to vary `target.mode` and `persona.id`, plus random committed/uploaded list shapes and counter values.

| Property | Function under test | File |
|---|---|---|
| 1 | `parseRunFile` (double call, ordered reason, no leaked string) | `src/runs/upload.test.ts` |
| 2 | `scanForPhone` (first match in document order, structural path only) | `src/runs/upload.test.ts` |
| 3 | `appendUploaded` (append, key, select, duplicate, non-mutation) | `src/ReplayTab.test.tsx` |

### Example and markup tests

| Test | Covers | Requirements |
|---|---|---|
| Upload_Reason in validation order | one parse per reason: `file is too large` (size over limit), `not JSON`, `not a run`, `invalid field: <path>`, `non-synthetic phone number in field: <Field_Path>`, in order | 2.2, 2.4, 2.7, 11.4 |
| Upload message hygiene | every upload message (each reason plus the accept message) contains no planted out-of-range number, no planted secret-like string and no file name; literals built from fragments | 2.9, 2.10, 2.11, 11.6 |
| Config value | `UI_CONFIG.upload.maxBytes === 1_048_576` | 2.1 |
| Picker markup | `ReplayTab` renders the labelled native file input `Load Your Own run.json` in the controls, and in the empty state beside `No runs loaded.`; a player renders once one appended uploaded run is present with source `none` | 1.1, 1.2, 1.3, 4.3, 4.6 |
| Append-and-select markup | after appending an uploaded run to a caller that has a committed run, the Run selector shows `Run i/n` and `Run i/n · uploaded`; a duplicate upload appends a second entry (`upload:1`, `upload:2`) | 3.5, 3.6, 11.5 |
| Exorcism Diff scorecard | `Banner` with a given `diff` renders both Mode_Panels, the `BROKEN` and `FIXED` labels with each service code, the four Stat_Tile values (including `not measured`), the extra run-count/inconclusive note, the one-panel case, the source line, `No runs loaded.` for source `none`, and the skipped-files details | 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.9, 9.4, 11.7 |

### Preserved Baseline tests

The 12 Baseline files (216 passed, 1 skipped) stay green with nothing deleted, skipped or loosened (Requirement 11.3). In particular: `ReplayTab.test.tsx` (selection helpers, the single-run case with no Run selector, the matrix position), `report/ReportCards.test.tsx` (`tombstone--rise`, the epitaph, `card--rest`, class names), `dial/DialTab.test.tsx` (`Brick phone`), `runs/stats.test.ts` (`formatModeStats`, Requirement 7.10), `runs/load.test.ts` (committed-run checks, Requirement 2.12) and `build/plugins.test.ts` (Property 12, which now scans the two new files for forbidden imports, Node globals and `import.meta.glob`, Requirements 10.1–10.4). The new `runs/upload.ts` and `runs/upload-adapter.ts` import only relative paths inside `src` plus allow-listed specifiers, so the boundary scan passes with no new allow-list entry.

### Integration gates (checkpoint, not unit tests)

- `pnpm --filter @ghost-callers/web typecheck` exits 0 (Requirement 11.1), including the widened `LoadedRun.source` and the new `UiConfig.upload`.
- `pnpm --filter @ghost-callers/web build` exits 0 with zero warnings (Requirement 11.2); the CSP string in `build/plugins.ts` is unchanged (Requirement 10.4) and `styles.css` adds no remote `url()` or `@import` (Requirement 10.5).
- A manual pass in `pnpm --filter @ghost-callers/web dev`: pick and drop a valid run (it plays), reject an oversize/non-JSON/non-run/invalid/non-synthetic-phone file (fixed messages, nothing leaked), re-pick the same file, switch to the Dial tab and back (the uploaded run and counter survive, the banner and matrix are unchanged), the brick-phone bevel/grille/bezel scanlines and keycap press glow, the dramatic tombstone and exorcised endings, and the OS reduced-motion setting removing every new animation while the LCD shows only its two colours.

## Implementation plan (three tasks)

1. **Upload feature and its tests.** Add `UI_CONFIG.upload`; write `runs/upload.ts` (`parseRunFile`, `scanForPhone`, `KNOWN_FIELD_NAMES`, `UPLOAD_PHONE_PATTERN`, reasons) and `runs/upload-adapter.ts` (`useFileUpload`); widen `LoadedRun.source`; add `appendUploaded` and the upload UI, state and Run-option labels to `ReplayTab.tsx`; write Properties 1–3, the validation-order test, the message-hygiene test, the config test, the picker markup test and the append-and-select markup test.
2. **Chassis, grille, bezel and keypad polish.** Add the `.speaker-grille` and `.lcd-bezel` wrapper to `phone/Phone.tsx`; in `styles.css` add the chassis bevel/depth, the grille dots, the bezel recess and scanlines, the 3D keycaps and shared press glow, and move the frame off `.lcd` so it stays two-colour; record each new contrast pair as a comment.
3. **Scorecard, endings, reduced motion and verification.** Restructure `Banner.tsx` into `ModePanel`/`StatTile` with the extra note; add the `.scorecard`, `.mode-panel`, `.stat-tile`, tombstone, exorcised-card and inverted LCD-stamp styles and the reduced-motion freezes; write the scorecard markup test; run the typecheck, build and full `apps/web` suite gates.
