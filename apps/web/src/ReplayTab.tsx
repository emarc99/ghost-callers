import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { Haunting, Whisper } from "@ghost-callers/guard";
import type { RunReport } from "@ghost-callers/report";
import { NoRunsNotice } from "./Banner.js";
import { PbtMatrix } from "./PbtMatrix.js";
import { useSound } from "./audio/SoundContext.js";
import { UI_CONFIG } from "./config.js";
import type { Speed } from "./config.js";
import { Phone } from "./phone/Phone.js";
import { lcdLayout } from "./phone/lcd.js";
import { cuesFor, frameAt } from "./replay/frame.js";
import type { ReplayFrame, ThoughtLine } from "./replay/frame.js";
import { initialPlayer, playerReducer } from "./replay/player.js";
import { EndingCard, HauntingCard, WhisperCard } from "./report/ReportCards.js";
import type { ClipboardLike } from "./report/ReportCards.js";
import { beatDurationMs, buildTimeline } from "./replay/timeline.js";
import type { Beat } from "./replay/timeline.js";
import type { LoadedRun, RunLibrary } from "./runs/load.js";
import type { MatrixView } from "./runs/stats.js";
import { useFileUpload } from "./runs/upload-adapter.js";
import type { UseFileUpload } from "./runs/upload-adapter.js";

export type ReplayMode = "broken" | "fixed";

/** What the selectors show. `personaId` is null only when the mode has no runs. */
export interface ReplaySelection {
  readonly mode: ReplayMode;
  readonly personaId: string | null;
  /** Index among the selected caller's runs in the selected mode. */
  readonly runIndex: number;
}

export interface CallerOption {
  readonly personaId: string;
  /** The persona name stored in the run. */
  readonly name: string;
  readonly phoneNumber: string;
  /** Runs this caller has in the mode. */
  readonly runCount: number;
}

/** UTF-16 code unit order, the same on every machine (never localeCompare). */
const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const modeOf = (run: LoadedRun): ReplayMode => (run.report.target.mode === "fixed" ? "fixed" : "broken");

/** The runs of one caller in one mode, in library order. */
export function runsFor(runs: readonly LoadedRun[], mode: ReplayMode, personaId: string | null): readonly LoadedRun[] {
  if (personaId === null) return [];
  return runs.filter((run) => modeOf(run) === mode && run.report.persona.id === personaId);
}

/** The distinct personas among the mode's runs, ordered by phone number then persona id. */
export function callerOptions(runs: readonly LoadedRun[], mode: ReplayMode): readonly CallerOption[] {
  const byId = new Map<string, { name: string; phoneNumber: string; runCount: number }>();
  for (const run of runs) {
    if (modeOf(run) !== mode) continue;
    const { id, name, phoneNumber } = run.report.persona;
    const seen = byId.get(id);
    if (seen === undefined) byId.set(id, { name, phoneNumber, runCount: 1 });
    else seen.runCount += 1;
  }
  return [...byId.entries()]
    .map(([personaId, info]) => ({ personaId, ...info }))
    .sort((a, b) => byText(a.phoneNumber, b.phoneNumber) || byText(a.personaId, b.personaId));
}

/** Keeps the caller when it has a run in the mode, else the first caller; clamps the run index. */
export function resolveSelection(runs: readonly LoadedRun[], wanted: ReplaySelection): ReplaySelection {
  const callers = callerOptions(runs, wanted.mode);
  const kept = callers.find((c) => c.personaId === wanted.personaId) ?? callers[0];
  if (kept === undefined) return { mode: wanted.mode, personaId: null, runIndex: 0 };
  const last = kept.runCount - 1;
  const index = Number.isFinite(wanted.runIndex) ? Math.trunc(wanted.runIndex) : 0;
  return { mode: wanted.mode, personaId: kept.personaId, runIndex: Math.min(last, Math.max(0, index)) };
}

/** Broken mode, the first caller, run 0. */
export function initialSelection(runs: readonly LoadedRun[]): ReplaySelection {
  return resolveSelection(runs, { mode: "broken", personaId: null, runIndex: 0 });
}

/** Switching mode keeps the caller when it has a run there, else picks the first. Starts at run 0. */
export function selectMode(runs: readonly LoadedRun[], current: ReplaySelection, mode: ReplayMode): ReplaySelection {
  return resolveSelection(runs, { mode, personaId: current.personaId, runIndex: 0 });
}

export function selectCaller(runs: readonly LoadedRun[], current: ReplaySelection, personaId: string): ReplaySelection {
  return resolveSelection(runs, { mode: current.mode, personaId, runIndex: 0 });
}

export function selectRun(runs: readonly LoadedRun[], current: ReplaySelection, runIndex: number): ReplaySelection {
  return resolveSelection(runs, { ...current, runIndex });
}

/** The run a selection points at, or null when the mode has no runs. */
export function selectedRun(runs: readonly LoadedRun[], selection: ReplaySelection): LoadedRun | null {
  return runsFor(runs, selection.mode, selection.personaId)[selection.runIndex] ?? null;
}

export interface AppendUploadedResult {
  /** The earlier uploaded runs followed by the new one. */
  readonly uploaded: readonly LoadedRun[];
  /** Points at the new run in `[...committed, ...uploaded]`. */
  readonly selection: ReplaySelection;
}

/**
 * Appends one Uploaded_Run after every committed and earlier uploaded run and
 * returns the selection that points at it. `counter` is the Upload_Counter
 * value AFTER it grows by 1 for this upload, so the key is `upload:${counter}`
 * and the first key in a page session is `upload:1`. Pure: no state, no clock;
 * `committed` and `uploaded` are never mutated, and `committed` is not returned.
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
  const mode = modeOf(run);
  const personaId = report.persona.id;
  const runIndex = runsFor(merged, mode, personaId).indexOf(run);
  return { uploaded: nextUploaded, selection: resolveSelection(merged, { mode, personaId, runIndex }) };
}

const EMPTY_TIMELINE: readonly Beat[] = [];

const MODE_LABELS: Readonly<Record<ReplayMode, string>> = { broken: "Broken", fixed: "Fixed" };

export interface ReplayTabProps {
  readonly library: RunLibrary;
  /** The PBT vs. Ghost Callers matrix, rendered below the report cards. */
  readonly matrix: MatrixView;
  /** False while another tab is showing: the replay pauses and stays on its Beat. Defaults to true. */
  readonly active?: boolean;
}

export function ReplayTab({ library, matrix, active = true }: ReplayTabProps) {
  const { engine, withGesture } = useSound();
  // Uploaded_Runs and the Upload_Counter live in React state for the page session only:
  // nothing is written to Web Storage, IndexedDB, cookies or the network.
  const [uploaded, setUploaded] = useState<readonly LoadedRun[]>([]);
  const [uploadCounter, setUploadCounter] = useState(0);
  // The same two values, updated synchronously by acceptUpload. A second upload that lands
  // before React re-renders (or before the adapter picks up the new callback) still
  // appends after the first one instead of reading a stale closure.
  const latestUpload = useRef({ uploaded, counter: uploadCounter });
  // The player sees committed runs first, then uploads. The banner and matrix never see uploads.
  const runs = useMemo(() => [...library.runs, ...uploaded], [library.runs, uploaded]);
  const [wanted, setWanted] = useState<ReplaySelection>(() => initialSelection(runs));
  const selection = useMemo(() => resolveSelection(runs, wanted), [runs, wanted]);
  const run = useMemo(() => selectedRun(runs, selection), [runs, selection]);
  const report = run?.report ?? null;

  // One timeline per run.
  const timeline = useMemo(
    () => (report === null ? EMPTY_TIMELINE : buildTimeline(report.trace, report.target.serviceCode)),
    [report],
  );
  const [player, dispatch] = useReducer(playerReducer, timeline.length, (length) => initialPlayer(length));

  // The most recent frame played through the sound engine; null after a selection change.
  const previous = useRef<ReplayFrame | null>(null);

  function change(next: ReplaySelection): void {
    const resolved = resolveSelection(runs, next);
    const nextRun = selectedRun(runs, resolved);
    engine.stopAll();
    previous.current = null;
    setWanted(resolved);
    // Back to before the first Beat; the LCD clears because the frame at cursor -1 is idle.
    dispatch({
      type: "load",
      length: nextRun === null ? 0 : buildTimeline(nextRun.report.trace, nextRun.report.target.serviceCode).length,
    });
  }

  // Runs only for a file the Upload_Parser accepted; a rejected file never reaches here,
  // so it leaves the runs, the Upload_Counter, the selection and the player unchanged.
  function acceptUpload(accepted: RunReport): void {
    const counter = latestUpload.current.counter + 1;
    const result = appendUploaded(library.runs, latestUpload.current.uploaded, counter, accepted);
    latestUpload.current = { uploaded: result.uploaded, counter };
    const nextRun = selectedRun([...library.runs, ...result.uploaded], result.selection);
    engine.stopAll();
    previous.current = null;
    setUploaded(result.uploaded);
    setUploadCounter(counter);
    setWanted(result.selection);
    // Back to before the first Beat, exactly as a selector change does.
    dispatch({
      type: "load",
      length: nextRun === null ? 0 : buildTimeline(nextRun.report.trace, nextRun.report.target.serviceCode).length,
    });
  }

  const upload = useFileUpload(acceptUpload);

  // The only replay timer: one timeout per Beat while playing.
  useEffect(() => {
    if (player.status !== "playing" || report === null) return undefined;
    const ms = beatDurationMs(timeline, player.cursor, report.trace, UI_CONFIG.replay) / player.speed;
    const id = setTimeout(() => dispatch({ type: "tick" }), ms);
    return () => clearTimeout(id);
  }, [player.cursor, player.status, player.speed, timeline, report]);

  // Hidden tab: pause on the current Beat and cut sustained sound.
  useEffect(() => {
    if (!active) {
      dispatch({ type: "pause" });
      engine.stopAll();
    }
  }, [active, engine]);

  const frame = useMemo(
    () => (report === null ? null : frameAt(report, timeline, player.cursor, UI_CONFIG)),
    [report, timeline, player.cursor],
  );

  useEffect(() => {
    if (frame === null) return;
    for (const cue of cuesFor(previous.current, frame)) engine.play(cue);
    previous.current = frame;
  }, [frame, engine]);

  const layout = useMemo(
    () => (report === null ? null : lcdLayout(report.phoneConfig.human, UI_CONFIG.lcd)),
    [report],
  );

  // One Uploaded_Run is enough to show the player, even when the Run_Library source is none.
  if (runs.length === 0) {
    return (
      <div className="replay">
        <NoRunsNotice />
        <UploadControl upload={upload} />
        <PbtMatrix view={matrix} />
      </div>
    );
  }

  const callers = callerOptions(runs, selection.mode);
  // The selected caller's runs in the selected mode, committed first, then uploads.
  const modeRuns = runsFor(runs, selection.mode, selection.personaId);
  const runCount = modeRuns.length;
  const playing = player.status === "playing";
  const lastBeat = player.cursor >= player.length - 1;
  const lang = report?.persona.voice.languages[0];
  const pin = report?.trace.goal.facts["pin"];

  const onPlayPause = withGesture(() => dispatch({ type: playing ? "pause" : "play" }));
  const onStep = withGesture(() => dispatch({ type: "step" }));
  const onSpeed = (speed: Speed) => withGesture(() => dispatch({ type: "speed", speed }));

  const pulseTransitionMs =
    playing && report !== null
      ? Math.round(beatDurationMs(timeline, player.cursor, report.trace, UI_CONFIG.replay) / player.speed)
      : 0;

  return (
    <div className="replay">
      {/* The Replay_Controls row doubles as the Drop_Zone for one run.json. */}
      <div
        className={upload.dragActive ? "replay__controls is-drop-active" : "replay__controls"}
        {...upload.dropZoneProps}
      >
        <div className="replay__group" role="group" aria-label="Bank mode">
          {(["broken", "fixed"] as const).map((mode) => (
            <button
              key={mode}
              type="button"
              className="replay__button"
              aria-pressed={selection.mode === mode}
              onClick={() => change(selectMode(runs, selection, mode))}
            >
              {MODE_LABELS[mode]}
            </button>
          ))}
        </div>

        {callers.length > 0 && (
          <label className="replay__field">
            <span>Caller</span>
            <select
              value={selection.personaId ?? ""}
              onChange={(event) => change(selectCaller(runs, selection, event.target.value))}
            >
              {callers.map((caller) => (
                <option key={caller.personaId} value={caller.personaId}>
                  {caller.name}
                </option>
              ))}
            </select>
          </label>
        )}

        {runCount > 1 && (
          <label className="replay__field">
            <span>Run</span>
            <select
              value={selection.runIndex}
              onChange={(event) => change(selectRun(runs, selection, Number(event.target.value)))}
            >
              {modeRuns.map((modeRun, i) => (
                <option key={i} value={i}>
                  {modeRun.source === "upload" ? `Run ${i + 1}/${runCount} · uploaded` : `Run ${i + 1}/${runCount}`}
                </option>
              ))}
            </select>
          </label>
        )}

        {report !== null && (
          <>
            <button type="button" className="replay__button" onClick={onPlayPause} disabled={timeline.length === 0}>
              {playing ? "Pause" : "Play"}
            </button>
            <button type="button" className="replay__button" onClick={onStep} disabled={lastBeat}>
              Step
            </button>
            <div className="replay__group" role="group" aria-label="Speed">
              {UI_CONFIG.replay.speeds.map((speed) => (
                <button
                  key={speed}
                  type="button"
                  className="replay__button"
                  aria-pressed={player.speed === speed}
                  onClick={onSpeed(speed)}
                >
                  {`${speed}x`}
                </button>
              ))}
            </div>
          </>
        )}

        <UploadControl upload={upload} />
      </div>

      {report === null || frame === null || layout === null ? (
        <p className="notice">{`No ${MODE_LABELS[selection.mode].toLowerCase()} runs loaded.`}</p>
      ) : (
        <div className="replay__stage">
          <Phone
            layout={layout}
            lcd={frame.lcd}
            bars={frame.bars}
            maxBars={UI_CONFIG.signal.maxBars}
            pulse={frame.pulse}
            pulseTransitionMs={pulseTransitionMs}
            dead={frame.dead}
            stamp={frame.stamp}
            press={frame.press}
            autoPageMs={UI_CONFIG.lcd.pageFlipMs / player.speed}
            interactive={false}
          />
          <div className="replay__side">
            <ThoughtPanel thoughts={frame.thoughts} lang={lang} />
            {frame.ending !== null && <EndingCard ending={frame.ending} personaName={report.persona.name} pin={pin} />}
          </div>
        </div>
      )}

      {report !== null && <VerdictCards report={report} />}

      <PbtMatrix view={matrix} />
    </div>
  );
}

interface UploadControlProps {
  readonly upload: UseFileUpload;
}

/**
 * The Upload_Picker (a visible label around the native file input) and the
 * Upload_Status live region. The status paragraph is always rendered, empty
 * while idle, so the live region exists before the first message. Its text is
 * fixed by the adapter and never holds a file name or a value from the file.
 */
function UploadControl({ upload }: UploadControlProps) {
  return (
    <>
      <label className="upload">
        <span className="upload__label">Load Your Own run.json</span>
        <input className="upload__input" {...upload.inputProps} />
      </label>
      <p className="upload__status" role="status" aria-live="polite">
        {upload.status.message}
      </p>
    </>
  );
}

export interface ThoughtPanelProps {
  readonly thoughts: readonly ThoughtLine[];
  /** Language tag of the persona's first voice language. */
  readonly lang: string | undefined;
}

/** One line per thought: the keys pressed, then the caller's masked words. */
export function ThoughtPanel({ thoughts, lang }: ThoughtPanelProps) {
  return (
    <section className="thoughts" aria-label="Caller thoughts">
      <h2 className="thoughts__title">Caller thoughts</h2>
      {thoughts.length === 0 ? (
        <p className="thoughts__empty">No thoughts yet.</p>
      ) : (
        <ol className="thoughts__list">
          {thoughts.map((thought) => (
            <li key={thought.stepIndex} className="thoughts__line">
              <span className="thoughts__keys">{thought.keys}</span>
              <span className="thoughts__text" lang={lang}>
                {thought.text}
              </span>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

export interface VerdictCardsProps {
  readonly report: RunReport;
}

/**
 * Every Verdict of the run with the verdict the run recorded: hauntings first, then
 * whispers, each group in Verdict order under a heading with its count. Nothing is
 * promoted, demoted or hidden.
 */
export function VerdictCards({ report }: VerdictCardsProps) {
  const clipboard: ClipboardLike | undefined = typeof navigator === "undefined" ? undefined : navigator.clipboard;
  const pin = report.trace.goal.facts["pin"];
  const hauntings: Haunting[] = [];
  const whispers: Whisper[] = [];
  for (const verdict of report.verdicts) {
    if (verdict.verdict === "haunting") hauntings.push(verdict);
    else whispers.push(verdict);
  }

  if (report.verdicts.length === 0) {
    return (
      <section className="report" aria-label="Report cards">
        <p className="report__none">The caller made no complaints.</p>
      </section>
    );
  }

  return (
    <section className="report" aria-label="Report cards">
      <h2 className="report__heading">{`Proven hauntings (${hauntings.length})`}</h2>
      {hauntings.map((haunting, index) => (
        <HauntingCard key={`haunting-${index}`} haunting={haunting} trace={report.trace} clipboard={clipboard} />
      ))}
      <h2 className="report__heading">{`Unproven whispers (${whispers.length})`}</h2>
      {whispers.map((whisper, index) => (
        <WhisperCard key={`whisper-${index}`} whisper={whisper} pin={pin} />
      ))}
    </section>
  );
}
