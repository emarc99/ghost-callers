import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CSSProperties } from "react";
import { isDtmfKey } from "../audio/dtmf.js";
import type { DtmfKey } from "../audio/dtmf.js";
import { useSound } from "../audio/SoundContext.js";
import { pressCues } from "../audio/sound.js";
import type { Cue } from "../audio/sound.js";
import { UI_CONFIG } from "../config.js";
import { wrapLines } from "./lcd.js";
import type { LcdLayout } from "./lcd.js";
import type { LcdView, PulseView } from "./views.js";

export type { LcdView, PulseView } from "./views.js";

export type PhoneKey = DtmfKey | "call" | "clear" | "end" | "up" | "down";

export interface KeyPress {
  /** Changes on every new press so the same keys can light again. */
  readonly id: number;
  /** Characters to light in order; already masked when `masked`. */
  readonly keys: string;
  /** Light the keypad frame and click, no digit key, no DTMF. */
  readonly masked: boolean;
  /** Light the Call key after the keys (dial and redial). */
  readonly call: boolean;
}

export interface PhoneProps {
  readonly layout: LcdLayout;
  readonly lcd: LcdView;
  readonly bars: number;
  readonly maxBars: number;
  readonly pulse: PulseView;
  /** Drain bar CSS transition; 0 in the Dial tab. */
  readonly pulseTransitionMs: number;
  /** Stepped ink clip (LCD fade). */
  readonly dead: boolean;
  /** Exorcised stamp drawn in ink. */
  readonly stamp: string | null;
  readonly press: KeyPress | null;
  /** Replay: flip pages on this interval. Dial tab: null, use the scroll keys. */
  readonly autoPageMs: number | null;
  readonly interactive: boolean;
  readonly onKey?: (key: PhoneKey) => void;
}

/** One lit moment of a press: which key, whether the frame glows, and the cue played with it. */
export interface PressStep {
  readonly key: PhoneKey | null;
  readonly frame: boolean;
  readonly cue: Cue | null;
}

/**
 * The lighting sequence of a press, one step per sounded key. A masked press
 * has one click step per character that lights the frame and no digit key.
 * The Call key follows the keys when `press.call` is set.
 */
export function pressSteps(press: KeyPress): readonly PressStep[] {
  const steps: PressStep[] = pressCues(press.keys, press.masked).map((cue) => ({
    key: cue.kind === "dtmf" ? cue.key : null,
    frame: press.masked,
    cue,
  }));
  if (press.call) steps.push({ key: "call", frame: press.masked, cue: null });
  return steps;
}

/** The phone key a physical keyboard key stands for, or null. */
export function physicalKey(key: string): PhoneKey | null {
  if (isDtmfKey(key)) return key;
  switch (key) {
    case "Enter":
      return "call";
    case "Backspace":
      return "clear";
    case "Escape":
      return "end";
    case "ArrowUp":
      return "up";
    case "ArrowDown":
      return "down";
    default:
      return null;
  }
}

interface KeySpec {
  readonly key: PhoneKey;
  readonly label: string;
  readonly aria: string;
}

const DIGIT_KEYS: readonly KeySpec[] = [
  { key: "1", label: "1", aria: "Key 1" },
  { key: "2", label: "2", aria: "Key 2" },
  { key: "3", label: "3", aria: "Key 3" },
  { key: "4", label: "4", aria: "Key 4" },
  { key: "5", label: "5", aria: "Key 5" },
  { key: "6", label: "6", aria: "Key 6" },
  { key: "7", label: "7", aria: "Key 7" },
  { key: "8", label: "8", aria: "Key 8" },
  { key: "9", label: "9", aria: "Key 9" },
  { key: "*", label: "*", aria: "Key star" },
  { key: "0", label: "0", aria: "Key 0" },
  { key: "#", label: "#", aria: "Key hash" },
];

const FUNCTION_KEYS: readonly KeySpec[] = [
  { key: "call", label: "Call", aria: "Call" },
  { key: "clear", label: "Clear", aria: "Clear" },
  { key: "end", label: "End", aria: "End" },
];

const SCROLL_KEYS: readonly KeySpec[] = [
  { key: "up", label: "\u25B2", aria: "Scroll up" },
  { key: "down", label: "\u25BC", aria: "Scroll down" },
];

interface Paging {
  readonly key: string;
  readonly page: number;
}

interface PressProgress {
  readonly id: number;
  readonly step: number;
}

export function Phone(props: PhoneProps) {
  const { layout, lcd, bars, maxBars, pulse, pulseTransitionMs, dead, stamp, press, autoPageMs, interactive, onKey } =
    props;
  const sound = useSound();
  const gapMs = UI_CONFIG.replay.keyGapMs;

  // Pages. The page resets whenever the text changes, and during that render too.
  const source = lcd.kind === "idle" ? lcd.hint : lcd.kind === "screen" ? lcd.text : lcd.label;
  const lines = useMemo(() => wrapLines(source, layout.charsPerLine), [source, layout.charsPerLine]);
  const linesPerPage = Math.max(layout.linesPerPage, 1);
  const pages = Math.max(Math.ceil(lines.length / linesPerPage), 1);
  const textKey = `${layout.charsPerLine}:${layout.linesPerPage}\n${source}`;
  const [paging, setPaging] = useState<Paging>({ key: textKey, page: 0 });
  const page = Math.min(paging.key === textKey ? paging.page : 0, pages - 1);
  const pageText = lines.slice(page * linesPerPage, (page + 1) * linesPerPage);

  useEffect(() => {
    if (autoPageMs === null || pages < 2) return undefined;
    const timer = setInterval(() => {
      setPaging((previous) => {
        const current = previous.key === textKey ? previous.page : 0;
        return { key: textKey, page: (current + 1) % pages };
      });
    }, autoPageMs);
    return () => clearInterval(timer);
  }, [autoPageMs, pages, textKey]);

  // A press from the replay: light its keys in turn and play its cues.
  const steps = useMemo(() => (press === null ? [] : pressSteps(press)), [press]);
  const [progress, setProgress] = useState<PressProgress | null>(null);
  const pressId = press?.id ?? null;
  useEffect(() => {
    if (pressId === null || steps.length === 0) return undefined;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const first = steps[0];
    if (first?.cue != null) sound.engine.play(first.cue);
    steps.forEach((step, index) => {
      if (index === 0) return;
      timers.push(
        setTimeout(() => {
          setProgress({ id: pressId, step: index });
          if (step.cue !== null) sound.engine.play(step.cue);
        }, index * gapMs),
      );
    });
    timers.push(setTimeout(() => setProgress({ id: pressId, step: steps.length }), steps.length * gapMs));
    return () => {
      for (const timer of timers) clearTimeout(timer);
    };
    // Only a new press id restarts the sequence; the same press re-rendered must not replay.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pressId]);

  const stepIndex = press === null ? steps.length : progress?.id === press.id ? progress.step : 0;
  const activeStep = steps[stepIndex] ?? null;

  // A tap in interactive mode lights its key for one gap.
  const [tapped, setTapped] = useState<PhoneKey | null>(null);
  const tapTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (tapTimer.current !== null) clearTimeout(tapTimer.current);
    },
    [],
  );

  const handleKey = useCallback(
    (key: PhoneKey): void => {
      setTapped(key);
      if (tapTimer.current !== null) clearTimeout(tapTimer.current);
      tapTimer.current = setTimeout(() => {
        setTapped(null);
        tapTimer.current = null;
      }, gapMs);
      sound.engine.play(isDtmfKey(key) ? { kind: "dtmf", key } : { kind: "click" });
      if (key === "up" || key === "down") {
        const delta = key === "up" ? -1 : 1;
        setPaging((previous) => {
          const current = previous.key === textKey ? previous.page : 0;
          return { key: textKey, page: Math.min(Math.max(current + delta, 0), pages - 1) };
        });
      }
      onKey?.(key);
    },
    [gapMs, onKey, pages, sound.engine, textKey],
  );

  // Physical keyboard, interactive mode only.
  useEffect(() => {
    if (!interactive) return undefined;
    const listener = (event: KeyboardEvent): void => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey) return;
      const key = physicalKey(event.key);
      if (key === null) return;
      const target = event.target;
      if (target instanceof HTMLElement) {
        const tag = target.tagName;
        if (target.isContentEditable || tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
        // Enter on a focused button or link activates that control, not Call.
        if (key === "call" && (tag === "BUTTON" || tag === "A")) return;
      }
      event.preventDefault();
      sound.withGesture(handleKey)(key);
    };
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, [interactive, handleKey, sound]);

  const litKey: PhoneKey | null = activeStep?.key ?? tapped;
  const frameLit = activeStep?.frame === true;

  const lcdStyle = {
    "--lcd-chars": layout.charsPerLine,
    "--lcd-lines": layout.linesPerPage,
    "--lcd-aspect": UI_CONFIG.lcd.glyphAspect,
    "--pulse-ms": `${pulseTransitionMs}ms`,
  } as CSSProperties;

  const typed = lcd.typed === null ? "" : `> ${lcd.typed.slice(-Math.max(layout.charsPerLine, 1))}`;
  const stampLines = stamp === null ? [] : wrapLines(stamp, layout.charsPerLine);

  const seconds = Math.ceil(Math.max(pulse.remainingMs, 0) / 1000);
  const drainPct =
    pulse.lifetimeMs > 0 ? Math.min(Math.max((pulse.remainingMs / pulse.lifetimeMs) * 100, 0), 100) : 0;

  const renderKey = (spec: KeySpec) => (
    <button
      key={spec.key}
      type="button"
      className={litKey === spec.key ? "key key--lit" : "key"}
      data-key={spec.key}
      aria-label={spec.aria}
      disabled={!interactive}
      onClick={interactive ? () => sound.withGesture(handleKey)(spec.key) : undefined}
    >
      <span aria-hidden="true">{spec.label}</span>
    </button>
  );

  return (
    <div className="chassis" role="group" aria-label="Brick phone">
      <div className="speaker-grille" aria-hidden="true" />

      <div className="lcd-bezel">
        <div className={dead ? "lcd lcd--dead" : "lcd"} style={lcdStyle} data-kind={lcd.kind}>
          <div className="lcd__ink">
            <div className="lcd__head">
              <span className="lcd__signal" role="img" aria-label={`Signal ${bars} of ${maxBars} bars`}>
                {Array.from({ length: maxBars }, (_, index) => (
                  <span
                    key={index}
                    className={index < bars ? "lcd__bar" : "lcd__bar lcd__bar--off"}
                    style={{ height: `${((index + 1) / Math.max(maxBars, 1)) * 100}%` }}
                  />
                ))}
              </span>
              {pages > 1 ? <span className="lcd__page">{`page ${page + 1}/${pages}`}</span> : null}
            </div>

            <div
              className="lcd__text"
              role="status"
              aria-live="polite"
              data-reply-kind={lcd.kind === "screen" ? lcd.replyKind : undefined}
            >
              {pageText.map((line, index) => (
                <div key={index} className="lcd__line">
                  {line}
                </div>
              ))}
              {stamp !== null ? (
                <div className="lcd__stamp">
                  {stampLines.map((line, index) => (
                    <div key={index} className="lcd__line">
                      {line}
                    </div>
                  ))}
                </div>
              ) : null}
            </div>

            <div className="lcd__typed">{typed}</div>

            <div className={`pulse pulse--${pulse.state}`}>
              <div className="pulse__row">
                <span className="pulse__glyph" aria-hidden="true">
                  {pulse.state === "flatline" ? "\u2014" : "\u2665"}
                </span>
                <span className="pulse__time">{`${seconds}s`}</span>
                {pulse.assumed ? <span className="pulse__assumed">(assumed)</span> : null}
              </div>
              <div className="pulse__track">
                <div className="lcd__drain" style={{ width: `${drainPct}%` }} />
              </div>
            </div>
          </div>
        </div>
      </div>

      <div className={frameLit ? "keypad keypad--frame-lit" : "keypad"}>
        <div className="keypad__functions">{FUNCTION_KEYS.map(renderKey)}</div>
        <div className="keypad__scroll">{SCROLL_KEYS.map(renderKey)}</div>
        <div className="keypad__digits">{DIGIT_KEYS.map(renderKey)}</div>
      </div>
    </div>
  );
}
