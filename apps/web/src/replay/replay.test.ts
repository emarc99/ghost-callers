import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { VisitTrace } from "@ghost-callers/callers";
import type { SessionStatus, StepRecord } from "@ghost-callers/phone";
import { resolveConfig } from "@ghost-callers/protocol";
import type { ProtocolConfigOverrides } from "@ghost-callers/protocol";
import type { RunReport } from "@ghost-callers/report";
import { UI_CONFIG } from "../config.js";
import type { Cue } from "../audio/sound.js";
import { pinRunArb, playerScriptArb } from "../testing/arbitraries.js";
import { cuesFor, frameAt } from "./frame.js";
import type { ReplayFrame } from "./frame.js";
import { initialPlayer, playerReducer } from "./player.js";
import type { PlayerState } from "./player.js";
import { beatDurationMs, buildTimeline } from "./timeline.js";
import type { Beat } from "./timeline.js";

// Timeline and ending tests (tasks 6.4). Later tasks add Session Pulse, status,
// static-cue, player and PIN masking tests to this file.

// Property 7: The timeline covers every step once
// Validates: Requirements 8.1, 8.2, 8.3, 8.5, 9.1, 9.2, 9.4

const FIXTURE_FILES = {
  broken: "broken-mama-ngozi.json",
  fixed: "fixed-mama-ngozi.json",
} as const;

const SEED = 919;
const STAMP = "LINE EXORCISED · 0 HAUNTINGS";

interface Fixture {
  readonly name: "broken" | "fixed";
  readonly report: RunReport;
  readonly trace: VisitTrace;
  readonly timeline: readonly Beat[];
}

function loadFixture(name: "broken" | "fixed"): Fixture {
  const path = fileURLToPath(new URL(`../runs/fixtures/${FIXTURE_FILES[name]}`, import.meta.url));
  const report = JSON.parse(readFileSync(path, "utf8")) as RunReport;
  return {
    name,
    report,
    trace: report.trace,
    timeline: buildTimeline(report.trace, UI_CONFIG.serviceCode),
  };
}

const BROKEN = loadFixture("broken");
const FIXED = loadFixture("fixed");
const FIXTURES: readonly Fixture[] = [BROKEN, FIXED];

const frame = (fx: Fixture, cursor: number): ReplayFrame =>
  frameAt(fx.report, fx.timeline, cursor, UI_CONFIG);

/** Every frame from the idle cursor (-1) to the last Beat, with the cues between neighbours. */
function replayCues(fx: Fixture): readonly Cue[] {
  const cues: Cue[] = [];
  let previous: ReplayFrame | null = null;
  for (let cursor = -1; cursor < fx.timeline.length; cursor++) {
    const next = frame(fx, cursor);
    cues.push(...cuesFor(previous, next));
    previous = next;
  }
  return cues;
}

/** Non-empty recorded thoughts as (stepIndex, text), in step order. */
function recordedThoughts(trace: VisitTrace): readonly { stepIndex: number; text: string }[] {
  return trace.steps.flatMap((step, stepIndex) =>
    step.thought !== null && step.thought.trim() !== "" ? [{ stepIndex, text: step.thought }] : [],
  );
}

describe.each(FIXTURES)("buildTimeline on the $name fixture", (fx) => {
  it("gives two Beats per step, type then show, with stepIndex = floor(index / 2)", () => {
    expect(fx.trace.steps.length).toBeGreaterThan(0);
    expect(fx.timeline).toHaveLength(fx.trace.steps.length * 2);
    for (const [index, beat] of fx.timeline.entries()) {
      expect(beat.kind).toBe(index % 2 === 0 ? "type" : "show");
      expect(beat.stepIndex).toBe(Math.floor(index / 2));
    }
  });

  it("types the service code for the dial and the recorded input otherwise", () => {
    for (const [index, step] of fx.trace.steps.entries()) {
      const beat = fx.timeline[index * 2];
      expect(beat?.kind).toBe("type");
      if (beat?.kind !== "type") continue;
      if (step.action.kind === "input") {
        expect(beat.keys).toBe(step.action.input);
        expect(beat.call).toBe(false);
      } else {
        expect(beat.keys).toBe(UI_CONFIG.serviceCode);
        expect(beat.call).toBe(true);
      }
    }
  });
});

describe.each(FIXTURES)("beatDurationMs on the $name fixture", (fx) => {
  const { replay } = UI_CONFIG;

  it("keeps every Beat within the configured bounds", () => {
    for (const [index, beat] of fx.timeline.entries()) {
      const ms = beatDurationMs(fx.timeline, index, fx.trace, replay);
      if (beat.kind === "type") {
        const keysMs = (beat.keys.length + (beat.call ? 1 : 0)) * replay.keyGapMs;
        expect(ms).toBeGreaterThanOrEqual(replay.minBeatMs);
        expect(ms).toBeLessThanOrEqual(Math.max(replay.minBeatMs, keysMs) + replay.maxBeatMs);
      } else if (index === fx.timeline.length - 1) {
        expect(ms).toBe(replay.endBeatMs);
      } else {
        expect(ms).toBeGreaterThanOrEqual(replay.minBeatMs);
        expect(ms).toBeLessThanOrEqual(replay.maxBeatMs);
      }
    }
  });

  it("gives a slower recorded reply a longer type Beat", () => {
    // Step 1 types one key, so the key time sits under minBeatMs and the wait decides the length.
    const withNetworkMs = (networkMs: number): number => {
      const trace: VisitTrace = {
        ...fx.trace,
        steps: fx.trace.steps.map((step, i) =>
          i === 1 ? { ...step, record: { ...step.record, networkMs, serverMs: 0 } } : step,
        ),
      };
      return beatDurationMs(buildTimeline(trace, UI_CONFIG.serviceCode), 2, trace, replay);
    };
    const slowestUncappedMs = Math.floor(replay.maxBeatMs / replay.timeScale) - 1;
    expect(withNetworkMs(4000)).toBeGreaterThan(withNetworkMs(500));

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: slowestUncappedMs }),
        fc.integer({ min: 0, max: slowestUncappedMs }),
        (a, b) => {
          const [fast, slow] = a <= b ? [a, b] : [b, a];
          const fastBeat = withNetworkMs(fast);
          const slowBeat = withNetworkMs(slow);
          expect(slowBeat).toBeGreaterThanOrEqual(fastBeat);
          if (Math.round(slow * replay.timeScale) > Math.round(fast * replay.timeScale)) {
            expect(slowBeat).toBeGreaterThan(fastBeat);
          }
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });
});

describe.each(FIXTURES)("frames and ending on the $name fixture", (fx) => {
  const last = fx.timeline.length - 1;

  it("lists every non-empty recorded thought exactly once, in step order, at the last Beat", () => {
    const expected = recordedThoughts(fx.trace);
    expect(expected.length).toBeGreaterThan(0);
    const listed = frame(fx, last).thoughts.filter((t) => t.stepIndex >= 0);
    expect(listed.map((t) => t.stepIndex)).toEqual(expected.map((t) => t.stepIndex));
    // No recorded thought contains the PIN, so masking leaves each one unchanged.
    expect(listed.map((t) => t.text)).toEqual(expected.map((t) => t.text));
    expect(new Set(listed.map((t) => t.stepIndex)).size).toBe(listed.length);
  });

  it("carries the ending on the last frame only", () => {
    for (let cursor = -1; cursor < last; cursor++) {
      const f = frame(fx, cursor);
      expect(f.ending).toBeNull();
      expect(f.dead).toBe(false);
      expect(f.stamp).toBeNull();
    }
    const final = frame(fx, last);
    expect(final.ending).not.toBeNull();
    expect(final.ending?.kind).toBe(fx.report.ending.kind);
  });
});

describe("the broken run's tombstone", () => {
  const final = frame(BROKEN, BROKEN.timeline.length - 1);

  it("is dead with a flatline pulse and no stamp", () => {
    expect(BROKEN.report.ending.kind).toBe("tombstone");
    expect(final.dead).toBe(true);
    expect(final.pulse.state).toBe("flatline");
    expect(final.stamp).toBeNull();
  });

  it("emits flatline once and no chime across the replay", () => {
    const kinds = replayCues(BROKEN).map((c) => c.kind);
    expect(kinds.filter((k) => k === "flatline")).toHaveLength(1);
    expect(kinds.filter((k) => k === "chime")).toHaveLength(0);
  });

  it("emits flatline when the tombstone frame arrives", () => {
    const before = frame(BROKEN, BROKEN.timeline.length - 2);
    expect(before.pulse.state).not.toBe("flatline");
    expect(cuesFor(before, final).map((c) => c.kind)).toContain("flatline");
  });
});

describe("the fixed run's stamp", () => {
  const final = frame(FIXED, FIXED.timeline.length - 1);

  it(`shows ${STAMP} and is not dead`, () => {
    expect(FIXED.report.ending.kind).toBe("exorcised");
    expect(final.stamp).toBe(STAMP);
    expect(final.dead).toBe(false);
    expect(final.pulse.state).not.toBe("flatline");
  });

  it("emits chime once and no flatline across the replay", () => {
    const kinds = replayCues(FIXED).map((c) => c.kind);
    expect(kinds.filter((k) => k === "chime")).toHaveLength(1);
    expect(kinds.filter((k) => k === "flatline")).toHaveLength(0);
  });
});

describe("Property 7: the timeline covers every step once", () => {
  // Feature: brick-phone-ui, Property 7: The timeline covers every step once
  it("holds at any cursor of either fixture", () => {
    fc.assert(
      fc.property(fc.constantFrom(...FIXTURES), fc.nat(), (fx, n) => {
        const last = fx.timeline.length - 1;
        const cursor = (n % (last + 2)) - 1; // -1 .. last
        const f = frame(fx, cursor);

        // Two Beats per step, type then show.
        expect(fx.timeline).toHaveLength(fx.trace.steps.length * 2);

        // Thoughts so far: each recorded thought of the types played, once, in step order.
        const playedSteps = cursor < 0 ? -1 : Math.floor(cursor / 2);
        const expected = recordedThoughts(fx.trace)
          .filter((t) => t.stepIndex <= playedSteps)
          .map((t) => t.stepIndex);
        expect(f.thoughts.filter((t) => t.stepIndex >= 0).map((t) => t.stepIndex)).toEqual(expected);

        // The ending, the tombstone and the stamp belong to the last Beat only.
        const isLast = cursor === last;
        expect(f.ending !== null).toBe(isLast);
        expect(f.dead).toBe(isLast && fx.report.ending.kind === "tombstone");
        expect(f.stamp !== null).toBe(isLast && fx.report.ending.kind === "exorcised");

        // Cues between neighbours: flatline and chime only on the arrival at the last Beat.
        if (cursor >= 0) {
          const kinds = cuesFor(frame(fx, cursor - 1), f).map((c) => c.kind);
          expect(kinds.includes("flatline")).toBe(isLast && fx.report.ending.kind === "tombstone");
          expect(kinds.includes("chime")).toBe(isLast && fx.report.ending.kind === "exorcised");
        }
      }),
      { seed: SEED, numRuns: 100 },
    );
  });
});

// Session Pulse, status label and static-cue tests (task 6.5).
// Validates: Requirements 8.4, 13.3, 13.4, 13.5, 13.6, 13.7

const DEFAULT_LIFETIME_MS = 180_000;
const EDIT_STEP = 1;
const EDIT_SHOW_CURSOR = EDIT_STEP * 2 + 1;

/** A copy of the fixture with one step's record patched. The Beats stay the same. */
function withRecordEdit(fx: Fixture, stepIndex: number, patch: Partial<StepRecord>): Fixture {
  const steps = fx.trace.steps.map((step, i) =>
    i === stepIndex ? { ...step, record: { ...step.record, ...patch } } : step,
  );
  const trace: VisitTrace = { ...fx.trace, steps };
  return { ...fx, trace, report: { ...fx.report, trace }, timeline: buildTimeline(trace, UI_CONFIG.serviceCode) };
}

/** A copy of the fixture whose phone config carries the given protocol overrides (valid or not). */
function withProtocol(fx: Fixture, protocol: unknown): Fixture {
  const phoneConfig = { ...fx.report.phoneConfig, protocol: protocol as ProtocolConfigOverrides };
  return { ...fx, report: { ...fx.report, phoneConfig } };
}

function expectedPulseState(status: SessionStatus): "beating" | "resting" | "flatline" {
  return status === "open" ? "beating" : status === "ended" ? "resting" : "flatline";
}

describe.each(FIXTURES)("Session Pulse on the $name fixture", (fx) => {
  const resolved = resolveConfig(fx.report.phoneConfig.protocol);
  const lifetimeMs = resolved.ok ? resolved.value.sessionLifetimeMs : DEFAULT_LIFETIME_MS;
  const last = fx.timeline.length - 1;

  it("shows the lifetime minus the record's elapsed time, labelled assumed, at every show Beat", () => {
    expect(resolved.ok).toBe(true);
    for (const [cursor, beat] of fx.timeline.entries()) {
      if (beat.kind !== "show") continue;
      const rec = fx.trace.steps[beat.stepIndex]?.record;
      expect(rec).toBeDefined();
      if (rec === undefined) continue;
      const pulse = frame(fx, cursor).pulse;
      expect(pulse.lifetimeMs).toBe(lifetimeMs);
      expect(pulse.assumed).toBe(true);
      expect(pulse.remainingMs).toBe(Math.min(lifetimeMs, Math.max(0, lifetimeMs - rec.elapsedSessionMs)));
      const tombstoneNow = cursor === last && fx.report.ending.kind === "tombstone";
      expect(pulse.state).toBe(tombstoneNow ? "flatline" : expectedPulseState(rec.status));
    }
  });

  it("is idle and full before the first Beat", () => {
    expect(frame(fx, -1).pulse).toEqual({ state: "idle", remainingMs: lifetimeMs, lifetimeMs, assumed: true });
  });
});

describe("Session Pulse state and lifetime on edited copies", () => {
  const statuses: readonly SessionStatus[] = ["open", "ended", "dropped", "expired", "failed"];

  it.each(statuses)("maps status %s to its pulse state", (status) => {
    const edited = withRecordEdit(FIXED, EDIT_STEP, { status });
    expect(frame(edited, EDIT_SHOW_CURSOR).pulse.state).toBe(expectedPulseState(status));
  });

  it("clamps remainingMs to 0 past the lifetime and to the lifetime below 0 elapsed", () => {
    expect(FIXED.trace.steps.length).toBeGreaterThan(EDIT_STEP + 1);
    const past = withRecordEdit(FIXED, EDIT_STEP, { elapsedSessionMs: DEFAULT_LIFETIME_MS + 5000 });
    expect(frame(past, EDIT_SHOW_CURSOR).pulse.remainingMs).toBe(0);
    const negative = withRecordEdit(FIXED, EDIT_STEP, { elapsedSessionMs: -5000 });
    expect(frame(negative, EDIT_SHOW_CURSOR).pulse.remainingMs).toBe(DEFAULT_LIFETIME_MS);
  });

  it("uses the run's own session lifetime when the protocol config sets one", () => {
    const edited = withRecordEdit(withProtocol(FIXED, { sessionLifetimeMs: 60_000 }), EDIT_STEP, {
      elapsedSessionMs: 15_000,
    });
    const pulse = frame(edited, EDIT_SHOW_CURSOR).pulse;
    expect(pulse.lifetimeMs).toBe(60_000);
    expect(pulse.remainingMs).toBe(45_000);
    expect(pulse.assumed).toBe(true);
  });

  it("falls back to the default 180 s lifetime on an invalid protocol config", () => {
    for (const protocol of [{ sessionLifetimeMs: -5 }, { sessionLifetimeMs: 1.5 }, { sessionLifetimeMs: "soon" }]) {
      expect(resolveConfig(protocol as ProtocolConfigOverrides).ok).toBe(false);
      const edited = withRecordEdit(withProtocol(FIXED, protocol), EDIT_STEP, { elapsedSessionMs: 30_000 });
      const pulse = frame(edited, EDIT_SHOW_CURSOR).pulse;
      expect(pulse.lifetimeMs).toBe(DEFAULT_LIFETIME_MS);
      expect(pulse.remainingMs).toBe(DEFAULT_LIFETIME_MS - 30_000);
      expect(frame(edited, -1).pulse.remainingMs).toBe(DEFAULT_LIFETIME_MS);
    }
  });

  it("keeps remainingMs between 0 and the lifetime for any elapsed time and lifetime", () => {
    // Feature: brick-phone-ui, Session Pulse remaining time is the clamped lifetime minus elapsed
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 600_000 }),
        fc.integer({ min: -10_000, max: 1_000_000 }),
        (lifetime, elapsed) => {
          const edited = withRecordEdit(withProtocol(FIXED, { sessionLifetimeMs: lifetime }), EDIT_STEP, {
            elapsedSessionMs: elapsed,
          });
          const pulse = frame(edited, EDIT_SHOW_CURSOR).pulse;
          expect(pulse.lifetimeMs).toBe(lifetime);
          expect(pulse.remainingMs).toBe(Math.min(lifetime, Math.max(0, lifetime - elapsed)));
          expect(pulse.remainingMs).toBeGreaterThanOrEqual(0);
          expect(pulse.remainingMs).toBeLessThanOrEqual(lifetime);
        },
      ),
      { seed: SEED, numRuns: 100 },
    );
  });
});

describe("status labels for reply-less records", () => {
  const cases = [
    { status: "dropped", label: "LINE DROPPED", dropped: true },
    { status: "expired", label: "SESSION EXPIRED", dropped: false },
    { status: "failed", label: "SERVICE ERROR", dropped: false },
  ] as const;

  describe.each(FIXTURES)("on a copy of the $name fixture", (fx) => {
    it.each(cases)("shows $label for a $status record with no reply", ({ status, label, dropped }) => {
      const edited = withRecordEdit(fx, EDIT_STEP, {
        status,
        dropped,
        replyKind: null,
        screenText: "",
      });
      const f = frame(edited, EDIT_SHOW_CURSOR);
      expect(f.beat?.kind).toBe("show");
      expect(f.lcd).toEqual({ kind: "status", label, typed: null });
      expect(f.pulse.state).toBe("flatline");
      if (dropped) {
        expect(f.bars).toBe(0);
      } else {
        expect(f.bars).toBeGreaterThanOrEqual(1);
      }
    });
  });

  it("does not use a status label for a record that carries a reply", () => {
    const f = frame(FIXED, EDIT_SHOW_CURSOR);
    expect(f.lcd.kind).toBe("screen");
  });
});

describe("Property 8: signal bars show drops (the static cue half)", () => {
  const dropped = withRecordEdit(BROKEN, EDIT_STEP, { status: "dropped", dropped: true, replyKind: null, screenText: "" });
  const variants: readonly Fixture[] = [BROKEN, FIXED, dropped];

  it("emits static on the step into a dropped record, where the bars fall to 0", () => {
    const before = frame(dropped, EDIT_SHOW_CURSOR - 2);
    const after = frame(dropped, EDIT_SHOW_CURSOR);
    expect(before.bars).toBeGreaterThan(0);
    expect(after.bars).toBe(0);
    expect(cuesFor(before, after).map((c) => c.kind)).toContain("static");
  });

  it("emits no static for the first frame, or when the bars stay or rise", () => {
    expect(cuesFor(null, frame(dropped, EDIT_SHOW_CURSOR)).map((c) => c.kind)).not.toContain("static");
    const low = frame(dropped, EDIT_SHOW_CURSOR);
    const recovered = frame(dropped, EDIT_SHOW_CURSOR + 2);
    expect(recovered.bars).toBeGreaterThan(low.bars);
    expect(cuesFor(low, recovered).map((c) => c.kind)).not.toContain("static");
    expect(cuesFor(low, low).map((c) => c.kind)).not.toContain("static");
  });

  // Feature: brick-phone-ui, Property 8: Signal bars show drops
  it("emits static exactly when the bars fall between two frames", () => {
    fc.assert(
      fc.property(fc.constantFrom(...variants), fc.nat(), fc.nat(), (fx, a, b) => {
        const span = fx.timeline.length + 1; // cursors -1 .. last
        const previous = frame(fx, (a % span) - 1);
        const next = frame(fx, (b % span) - 1);
        const kinds = cuesFor(previous, next).map((c) => c.kind);
        expect(kinds.includes("static")).toBe(next.bars < previous.bars);
        expect(kinds.filter((k) => k === "static").length).toBeLessThanOrEqual(1);
        expect(cuesFor(null, next).map((c) => c.kind)).not.toContain("static");
      }),
      { seed: SEED, numRuns: 100 },
    );
  });
});

// Replay player tests (task 6.6).
// Validates: Requirements 7.5, 7.7, 7.8, 7.9, 7.10, 7.11

describe("Property 3: the replay player stays in bounds", () => {
  it("starts idle at cursor -1 and plays an empty timeline nowhere", () => {
    const empty = initialPlayer(0);
    expect(empty).toMatchObject({ length: 0, cursor: -1, status: "idle" });
    for (const type of ["play", "step", "tick"] as const) {
      expect(playerReducer(empty, { type })).toEqual(empty);
    }
  });

  it("plays one Beat per tick and ends on the last", () => {
    let s = playerReducer(initialPlayer(3), { type: "play" });
    expect([s.cursor, s.status]).toEqual([0, "playing"]);
    s = playerReducer(s, { type: "tick" });
    s = playerReducer(s, { type: "tick" });
    expect([s.cursor, s.status]).toEqual([2, "ended"]);
    expect(playerReducer(s, { type: "tick" })).toEqual(s);
  });

  // Feature: brick-phone-ui, Property 3: The replay player stays in bounds
  it("keeps the cursor and status consistent through any event sequence", () => {
    fc.assert(
      fc.property(playerScriptArb, ({ length, events }) => {
        let state: PlayerState = initialPlayer(length);
        const check = (s: PlayerState): void => {
          const last = s.length - 1;
          expect(s.cursor).toBeGreaterThanOrEqual(-1);
          expect(s.cursor).toBeLessThanOrEqual(last);
          expect(s.status === "idle").toBe(s.cursor === -1);
          expect(s.status === "ended").toBe(s.length >= 1 && s.cursor === last);
          if (s.status === "playing") expect(s.cursor).toBeLessThan(last);
        };
        check(state);

        for (const event of events) {
          const before = state;
          state = playerReducer(before, event);
          check(state);

          if (event.type === "pause" || event.type === "speed") {
            expect(state.cursor).toBe(before.cursor);
          }
          if (event.type === "tick" && before.status !== "playing") {
            expect(state.cursor).toBe(before.cursor);
          }
          if (event.type === "step" || event.type === "tick") {
            expect(state.cursor).toBeGreaterThanOrEqual(before.cursor);
            expect(state.cursor - before.cursor).toBeLessThanOrEqual(1);
          }
          if (event.type === "load") {
            expect(state.length).toBe(event.length);
            expect(state.cursor).toBe(-1);
          }
          if (event.type === "speed") expect(state.speed).toBe(event.speed);
        }
      }),
      { seed: SEED, numRuns: 100 },
    );
  });
});

// PIN masking in replay frames (task 6.7). The PIN values here are synthetic.
// Validates: Requirements 8.7, 16.1, 16.2

/** True when `text` holds `pin` with no ASCII digit directly before or after it. */
function holdsStandalonePin(text: string, pin: string): boolean {
  return new RegExp(`(?<![0-9])${pin}(?![0-9])`).test(text);
}

/** Every string the LCD can show. */
function lcdStrings(lcd: ReplayFrame["lcd"]): readonly string[] {
  const typed = lcd.typed === null ? [] : [lcd.typed];
  switch (lcd.kind) {
    case "idle":
      return [lcd.hint, ...typed];
    case "screen":
      return [lcd.text, ...typed];
    case "status":
      return [lcd.label, ...typed];
  }
}

describe("Property 4: the PIN never reaches the screen or the thought panel (frame half)", () => {
  it("masks the committed broken run's PIN step and keeps the press masked", () => {
    const pin = BROKEN.trace.goal.facts["pin"];
    const pinStep = BROKEN.trace.steps.findIndex((s) => s.action.kind === "input" && s.action.input === pin);
    expect(pin).toBeDefined();
    expect(pinStep).toBeGreaterThan(0);
    const press = frame(BROKEN, pinStep * 2).press;
    expect(press?.masked).toBe(true);
    expect(press?.keys).toBe("****");
    expect(frame(BROKEN, 1).press).toBeNull();
    expect(frame(BROKEN, 2).press?.masked).toBe(false);
  });

  // Feature: brick-phone-ui, Property 4: The PIN never reaches the screen, the thought panel or a card
  // **Validates: Requirements 8.7, 16.1, 16.2**
  it("holds the PIN as a standalone digit run in no LCD text, typed key, press key or thought line", () => {
    fc.assert(
      fc.property(pinRunArb, (report) => {
        const pin = report.trace.goal.facts["pin"];
        expect(pin).toMatch(/^[0-9]{4}$/);
        if (pin === undefined) return;
        const timeline = buildTimeline(report.trace, UI_CONFIG.serviceCode);
        const pinStep = report.trace.steps.findIndex((s) => s.action.kind === "input" && s.action.input === pin);
        expect(pinStep).toBeGreaterThan(0);

        // The generator did put the PIN in the raw run, so the check below is not vacuous.
        expect(report.trace.steps.some((s) => holdsStandalonePin(s.record.screenText, pin))).toBe(true);
        expect(holdsStandalonePin(report.trace.finalThought ?? "", pin)).toBe(true);

        for (let cursor = -1; cursor < timeline.length; cursor++) {
          const f = frameAt(report, timeline, cursor, UI_CONFIG);
          for (const text of lcdStrings(f.lcd)) expect(holdsStandalonePin(text, pin)).toBe(false);
          if (f.press !== null) {
            expect(holdsStandalonePin(f.press.keys, pin)).toBe(false);
            // Masked exactly when the typed keys held the PIN.
            const beat = timeline[cursor];
            expect(beat?.kind).toBe("type");
            if (beat?.kind === "type") expect(f.press.masked).toBe(holdsStandalonePin(beat.keys, pin));
          }
          for (const line of f.thoughts) {
            expect(holdsStandalonePin(line.keys, pin)).toBe(false);
            expect(holdsStandalonePin(line.text, pin)).toBe(false);
          }
        }

        // The PIN step's type Beat is a masked press that shows only the mask.
        const pinPress = frameAt(report, timeline, pinStep * 2, UI_CONFIG).press;
        expect(pinPress?.masked).toBe(true);
        expect(pinPress?.keys).toBe("****");

        // The final thought is masked too, on the last Beat.
        const last = frameAt(report, timeline, timeline.length - 1, UI_CONFIG);
        expect(last.thoughts.at(-1)?.stepIndex).toBe(-1);
      }),
      { seed: SEED, numRuns: 100 },
    );
  });
});
