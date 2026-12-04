import { useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import type { Haunting, Whisper } from "@ghost-callers/guard";
import type { RunReport } from "@ghost-callers/report";
import { NoRunsNotice } from "./Banner.js";
import { Contours } from "./Contours.js";
import { PbtMatrix } from "./PbtMatrix.js";
import { useSound } from "./audio/SoundContext.js";
import { UI_CONFIG } from "./config.js";
import type { Speed } from "./config.js";
import { Phone } from "./phone/Phone.js";
import { lcdLayout } from "./phone/lcd.js";
import { runEvp } from "./replay/evp.js";
import type { RunEvp } from "./replay/evp.js";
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

/** A run's network profile name for display: `2G-Weak` reads `2G Weak`. */
export function networkLabel(name: string): string {
  return name.replace(/-/g, " ").trim();
}

export interface ReplayTabProps {
  readonly library: RunLibrary;
  /** The PBT vs. Ghost Callers matrix, rendered below the report cards. */
  readonly matrix: MatrixView;
  /** False while another tab is showing: the replay pauses and stays on its Beat. Defaults to true. */
  readonly active?: boolean;
  /**
   * Committed-run summary shown in the hero band beside the run's own EVP Spectrum, above
   * the deck. App passes the Exorcism Delta here.
   */
  readonly delta?: ReactNode;
  /**
   * The committed-run scorecard shown below the deck, beside the caller thoughts and above
   * the report cards. App passes the Exorcism Diff banner here.
   */
  readonly scorecard?: ReactNode;
}

/** The headline block shared by every state of the Replay tab. */
function StageIntro() {
  return (
    <div className="stage__intro">
      <h2 className="stage__headline">No receipt, no haunting.</h2>
      <p className="stage__lede">
        {`AI callers on simulated feature phones dial ${UI_CONFIG.serviceCode} USSD banking. Ghosts testify; deterministic code keeps the receipts.`}
      </p>
    </div>
  );
}

/**
 * Identity of the Live Thought Toast: the run and the step of its newest thought, or null
 * before the first Beat or when there is no thought yet. A new key shows a new toast.
 */
export function toastKeyFor(runKey: string | null, latest: ThoughtLine | null, cursor: number): string | null {
  return runKey !== null && latest !== null && cursor >= 0 ? `${runKey}|${latest.stepIndex}` : null;
}

interface ToastView {
  readonly key: string;
  readonly thought: ThoughtLine;
  readonly name: string;
  readonly network: string;
}

export function ReplayTab({ library, matrix, active = true, delta, scorecard }: ReplayTabProps) {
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
    setToastShown(null);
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
    setToastShown(null);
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

  const evp = useMemo(() => (report === null ? null : runEvp(report, UI_CONFIG.evp.bands)), [report]);

  // Live Thought Toast: one per new thought during the replay, gone after toastMs. The key
  // names the run and the thought's step, so the next thought, a seek or a run switch
  // replaces or clears it, and replaying the same run shows each thought again.
  const latest = frame === null ? null : (frame.thoughts[frame.thoughts.length - 1] ?? null);
  const toastKey = toastKeyFor(run?.key ?? null, latest, player.cursor);
  const [toastShown, setToastShown] = useState<string | null>(null);
  useEffect(() => {
    setToastShown(toastKey);
    if (toastKey === null) return undefined;
    const id = setTimeout(() => setToastShown(null), UI_CONFIG.replay.toastMs);
    return () => clearTimeout(id);
  }, [toastKey]);
  const toast: ToastView | null =
    toastShown !== null && toastShown === toastKey && latest !== null && report !== null
      ? {
          key: toastShown,
          thought: latest,
          name: report.persona.name,
          network: networkLabel(report.phoneConfig.network.name),
        }
      : null;

  const deckClass = upload.dragActive ? "replay__controls is-drop-active" : "replay__controls";

  // One Uploaded_Run is enough to show the player, even when the Run_Library source is none.
  if (runs.length === 0) {
    return (
      <div className="replay">
        <div className="stage">
          <Contours />
          <div className="stage__editorial">
            <StageIntro />
            <NoRunsNotice />
          </div>
        </div>
        {/* The deck doubles as the Drop_Zone for one run.json, even before any run exists. */}
        <div className={deckClass} {...upload.dropZoneProps}>
          <div className="deck__row">
            <div className="deck__upload">
              <UploadControl upload={upload} />
            </div>
          </div>
        </div>
        {scorecard !== undefined && (
          <div className="dossier">
            <div className="dossier__scorecard">{scorecard}</div>
          </div>
        )}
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
  const onSeek = withGesture((cursor: number) => {
    engine.stopAll();
    dispatch({ type: "seek", cursor });
  });

  const pulseTransitionMs =
    playing && report !== null
      ? Math.round(beatDurationMs(timeline, player.cursor, report.trace, UI_CONFIG.replay) / player.speed)
      : 0;

  const ready = report !== null && frame !== null && layout !== null;
  const showBand = delta !== undefined || evp !== null;

  return (
    <div className="replay">
      <div className="stage">
        <Contours />
        <div className="stage__editorial">
          <StageIntro />
          {report === null || frame === null ? (
            <p className="notice">{`No ${MODE_LABELS[selection.mode].toLowerCase()} runs loaded.`}</p>
          ) : (
            frame.ending !== null && <EndingCard ending={frame.ending} personaName={report.persona.name} pin={pin} />
          )}
          {showBand && (
            <div className="telemetry">
              {delta}
              {evp !== null && run !== null && (
                <EvpSpectrum
                  key={run.key}
                  evp={evp}
                  playheadStep={frame?.beat?.stepIndex ?? -1}
                  playing={playing}
                />
              )}
            </div>
          )}
        </div>

        {ready && (
          <div className="stage__studio">
            {/* Never overlaps the phone: a reserved slot above it, hidden from assistive technology. */}
            <div className="toast-slot" aria-hidden="true">
              {toast !== null && (
                <div
                  key={toast.key}
                  className={`toast toast--${selection.mode}`}
                  style={{ "--toast-ms": `${UI_CONFIG.replay.toastMs}ms` } as CSSProperties}
                >
                  <p className="toast__meta">
                    <span className="toast__name">{toast.name}</span>
                    <span className="toast__sep">·</span>
                    <span>{toast.network}</span>
                    <span className="toast__sep">·</span>
                    <span className="toast__keys">{`[${toast.thought.keys}]`}</span>
                  </p>
                  <p className="toast__text" lang={lang}>
                    {toast.thought.text}
                  </p>
                </div>
              )}
            </div>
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
          </div>
        )}
      </div>

      {/* The bolted control deck. It doubles as the Drop_Zone for one run.json. */}
      <div className={deckClass} {...upload.dropZoneProps}>
        {report !== null && <Tuner timeline={timeline} cursor={player.cursor} onSeek={onSeek} />}

        <div className="deck__row">
          <div className="deck__cluster">
            <span className="deck__engrave" aria-hidden="true">
              Bank
            </span>
            <div className="replay__group" role="group" aria-label="Bank mode">
              {(["broken", "fixed"] as const).map((mode) => (
                <button
                  key={mode}
                  type="button"
                  className={`replay__button replay__button--${mode}`}
                  aria-pressed={selection.mode === mode}
                  onClick={() => change(selectMode(runs, selection, mode))}
                >
                  {MODE_LABELS[mode]}
                </button>
              ))}
            </div>
          </div>

          {callers.length > 0 && (
            <div className="deck__cluster deck__cluster--presets">
              <span className="deck__engrave" aria-hidden="true">
                Caller preset
              </span>
              <div className="replay__group deck__presets" role="group" aria-label="Caller">
                {callers.map((caller) => {
                  const network = runsFor(runs, selection.mode, caller.personaId)[0]?.report.phoneConfig.network.name;
                  return (
                    <button
                      key={caller.personaId}
                      type="button"
                      className="replay__button preset"
                      aria-pressed={selection.personaId === caller.personaId}
                      onClick={() => change(selectCaller(runs, selection, caller.personaId))}
                    >
                      <span className="preset__name">{caller.name}</span>
                      {network !== undefined && (
                        <>
                          <span className="preset__sep" aria-hidden="true">
                            {" · "}
                          </span>
                          <span className="preset__network">{networkLabel(network)}</span>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {runCount > 1 && (
            <label className="replay__field">
              <span className="deck__engrave">Run</span>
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
            <div className="deck__cluster">
              <span className="deck__engrave" aria-hidden="true">
                Transport
              </span>
              <div className="deck__transport">
                <button
                  type="button"
                  className="replay__button replay__button--primary"
                  onClick={onPlayPause}
                  disabled={timeline.length === 0}
                >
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
                      className="replay__button replay__button--speed"
                      aria-pressed={player.speed === speed}
                      onClick={onSpeed(speed)}
                    >
                      {`${speed}x`}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          <div className="deck__upload">
            <UploadControl upload={upload} />
          </div>
        </div>
      </div>

      {/* Forensic dossier, back on gallery white: this call's transcript beside the committed-run scorecard. */}
      {(frame !== null || scorecard !== undefined) && (
        <div className="dossier">
          {frame !== null && (
            <div className="dossier__thoughts">
              <ThoughtPanel thoughts={frame.thoughts} lang={lang} />
            </div>
          )}
          {scorecard !== undefined && <div className="dossier__scorecard">{scorecard}</div>}
        </div>
      )}

      {report !== null && <VerdictCards report={report} />}

      <PbtMatrix view={matrix} />
    </div>
  );
}

interface TunerProps {
  readonly timeline: readonly Beat[];
  /** The player cursor: -1 before the first Beat. */
  readonly cursor: number;
  /** Called with the Beat to jump to; -1 goes back to before the first Beat. */
  readonly onSeek: (cursor: number) => void;
}

const tickClass = (beat: Beat): string =>
  beat.kind === "show" ? "tuner__tick" : beat.call ? "tuner__tick tuner__tick--call" : "tuner__tick tuner__tick--key";

/**
 * Beat-Tuner: one tick per Beat (tall amber ticks for a dial or redial, medium ticks for a
 * keypress, short ticks for a screen) and a sodium-amber needle at (cursor + 1) / length.
 * A native range input lies over the rail, so a click, a drag or the arrow keys seek.
 */
export function Tuner({ timeline, cursor, onSeek }: TunerProps) {
  const n = timeline.length;
  const position = Math.min(Math.max(cursor + 1, 0), n);
  const needle = n === 0 ? 0 : (position / n) * 100;
  const pad = (value: number): string => String(value).padStart(2, "0");
  const percent = (value: number): string => `${Number(value.toFixed(3))}%`;
  return (
    <div className="tuner">
      <span className="deck__engrave tuner__label" aria-hidden="true">
        Beat tuner
      </span>
      <div className="tuner__track">
        <input
          className="tuner__input"
          type="range"
          min={0}
          max={n}
          step={1}
          value={position}
          disabled={n === 0}
          aria-label="Replay position"
          aria-valuetext={position === 0 ? "Before the first beat" : `Beat ${position} of ${n}`}
          onChange={(event) => onSeek(Number(event.target.value) - 1)}
        />
        <div className="tuner__rail" aria-hidden="true">
          <div className="tuner__scale">
            {timeline.map((beat, index) => (
              <span key={index} className={tickClass(beat)} style={{ left: percent(((index + 1) / n) * 100) }} />
            ))}
            <span className="tuner__needle" style={{ left: percent(needle) }} />
          </div>
        </div>
      </div>
      <span className="tuner__readout" aria-hidden="true">{`${pad(position)} / ${pad(n)}`}</span>
    </div>
  );
}

interface EvpSpectrumProps {
  readonly evp: RunEvp;
  /** Step of the Beat on screen; -1 before the first Beat. */
  readonly playheadStep: number;
  readonly playing: boolean;
}

/** The formula behind the readout, for the tooltip and assistive technology. */
export function evpCaption(evp: RunEvp): string {
  if (evp.total === 0) return `No proven receipts across ${evp.steps} steps. The line is calm.`;
  const receipts = `${evp.receipts} proven ${evp.receipts === 1 ? "receipt" : "receipts"}`;
  return `${receipts} × (1 + reply stress against the ${evp.deadlineMs / 1000} s deadline), across ${evp.steps} steps. Crimson: proven receipts. Amber: reply-stress weight.`;
}

/**
 * EVP Spectrum of the selected run (see replay/evp.ts for what each bar measures). Every
 * band shows from the start: proven receipts in crimson with the reply-stress weight in
 * amber on top. The band under the playhead breathes while playing. A run without a proven
 * receipt is flat and calm at 0.0. The formula lives in the tooltip and in hidden text.
 */
export function EvpSpectrum({ evp, playheadStep, playing }: EvpSpectrumProps) {
  const calm = evp.total === 0;
  const caption = evpCaption(evp);
  return (
    <section className={calm ? "evp evp--calm" : "evp evp--haunted"} aria-label="EVP spectrum" title={caption}>
      <div className="evp__head">
        <h2 className="eyebrow">EVP spectrum</h2>
        <p className="evp__readout">{evp.total.toFixed(1)}</p>
      </div>
      <div className="evp__bars" aria-hidden="true">
        {evp.bands.map((band, index) => {
          const silent = band.signal === 0;
          const live = playing && !silent && band.firstStep <= playheadStep && playheadStep <= band.lastStep;
          const className = silent ? "evp__bar evp__bar--silent" : live ? "evp__bar evp__bar--live" : "evp__bar";
          // Share of the bar drawn as proven receipts (crimson); the rest is reply-stress weight (amber).
          const split = silent ? 1 : band.receipts / band.signal;
          const style = {
            "--evp-level": band.level.toFixed(3),
            "--evp-split": `${(split * 100).toFixed(1)}%`,
            "--evp-i": index,
          } as CSSProperties;
          return <span key={index} className={className} style={style} />;
        })}
      </div>
      <p className="sr-only">{caption}</p>
    </section>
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

/** One line per thought: the keys pressed, then the caller's masked words. The newest stays in view. */
export function ThoughtPanel({ thoughts, lang }: ThoughtPanelProps) {
  const list = useRef<HTMLOListElement | null>(null);
  const count = thoughts.length;
  useEffect(() => {
    const element = list.current;
    if (element !== null) element.scrollTop = element.scrollHeight;
  }, [count]);
  return (
    <section className="thoughts" aria-label="Caller thoughts">
      <h2 className="thoughts__title">Caller thoughts</h2>
      {thoughts.length === 0 ? (
        <p className="thoughts__empty">No thoughts yet.</p>
      ) : (
        <ol className="thoughts__list" ref={list}>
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
 * promoted, demoted or hidden. On wide screens the two groups sit side by side.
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
      <div className="report__column report__column--proven">
        <h2 className="report__heading">{`Proven hauntings (${hauntings.length})`}</h2>
        {hauntings.map((haunting, index) => (
          <HauntingCard key={`haunting-${index}`} haunting={haunting} trace={report.trace} clipboard={clipboard} />
        ))}
      </div>
      <div className="report__column report__column--unproven">
        <h2 className="report__heading">{`Unproven whispers (${whispers.length})`}</h2>
        {whispers.map((whisper, index) => (
          <WhisperCard key={`whisper-${index}`} whisper={whisper} pin={pin} />
        ))}
      </div>
    </section>
  );
}
