import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { UI_CONFIG } from "../config.js";
import { initialPlayer, playerReducer } from "./player.js";
import type { PlayerEvent, PlayerState } from "./player.js";

const run = (state: PlayerState, ...events: PlayerEvent[]): PlayerState => events.reduce(playerReducer, state);

describe("playerReducer seek (Beat-Tuner)", () => {
  it("does nothing on an empty timeline or a non-finite cursor", () => {
    const empty = initialPlayer(0);
    expect(playerReducer(empty, { type: "seek", cursor: 3 })).toBe(empty);
    const loaded = initialPlayer(10);
    expect(playerReducer(loaded, { type: "seek", cursor: Number.NaN })).toBe(loaded);
  });

  it("jumps to a Beat and pauses there when the player was not playing", () => {
    expect(run(initialPlayer(10), { type: "seek", cursor: 4 })).toMatchObject({ cursor: 4, status: "paused" });
  });

  it("keeps playing from the new Beat when it was playing", () => {
    const playing = run(initialPlayer(10), { type: "play" });
    expect(run(playing, { type: "seek", cursor: 6 })).toMatchObject({ cursor: 6, status: "playing" });
  });

  it("clamps past the end to the last Beat, which ends the replay", () => {
    expect(run(initialPlayer(10), { type: "seek", cursor: 99 })).toMatchObject({ cursor: 9, status: "ended" });
  });

  it("goes back to before the first Beat below 0, keeping the speed", () => {
    const fast = run(initialPlayer(10), { type: "speed", speed: 4 }, { type: "play" }, { type: "seek", cursor: 5 });
    expect(run(fast, { type: "seek", cursor: -1 })).toEqual({ length: 10, cursor: -1, status: "idle", speed: 4 });
  });

  it("truncates a fractional cursor", () => {
    expect(run(initialPlayer(10), { type: "seek", cursor: 3.9 }).cursor).toBe(3);
  });

  it("Property: a seek keeps the cursor in range and never changes the length or the speed", () => {
    const eventArb: fc.Arbitrary<PlayerEvent> = fc.oneof(
      fc.constant<PlayerEvent>({ type: "play" }),
      fc.constant<PlayerEvent>({ type: "pause" }),
      fc.constant<PlayerEvent>({ type: "step" }),
      fc.constant<PlayerEvent>({ type: "tick" }),
      fc.constantFrom(...UI_CONFIG.replay.speeds).map((speed): PlayerEvent => ({ type: "speed", speed })),
      fc.integer({ min: -5, max: 60 }).map((cursor): PlayerEvent => ({ type: "seek", cursor })),
    );
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 50 }), fc.array(eventArb, { maxLength: 30 }), (length, events) => {
        let state = initialPlayer(length);
        for (const event of events) {
          const next = playerReducer(state, event);
          expect(next.length).toBe(length);
          expect(next.cursor).toBeGreaterThanOrEqual(-1);
          expect(next.cursor).toBeLessThanOrEqual(length - 1);
          if (event.type === "seek") {
            expect(next.speed).toBe(state.speed);
            expect(next.cursor).toBe(Math.min(Math.max(event.cursor, -1), length - 1));
            expect(next.status === "ended").toBe(next.cursor === length - 1);
          }
          state = next;
        }
      }),
      { seed: 919, numRuns: 200 },
    );
  });
});
