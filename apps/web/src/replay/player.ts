import type { Speed } from "../config.js";

export type PlayerStatus = "idle" | "playing" | "paused" | "ended";

export interface PlayerState {
  /** Timeline length. */
  readonly length: number;
  /** -1 before the first Beat, else 0..length-1. */
  readonly cursor: number;
  readonly status: PlayerStatus;
  readonly speed: Speed;
}

export type PlayerEvent =
  | { readonly type: "load"; readonly length: number }
  | { readonly type: "play" }
  | { readonly type: "pause" }
  | { readonly type: "step" }
  | { readonly type: "tick" }
  | { readonly type: "speed"; readonly speed: Speed }
  /** Jump to a Beat (the Beat-Tuner). Below 0 goes back to before the first Beat; keeps playing if it was. */
  | { readonly type: "seek"; readonly cursor: number };

export function initialPlayer(length: number, speed: Speed = 1): PlayerState {
  return { length: Number.isFinite(length) ? Math.max(0, Math.trunc(length)) : 0, cursor: -1, status: "idle", speed };
}

export function playerReducer(s: PlayerState, e: PlayerEvent): PlayerState {
  const last = s.length - 1;
  const at = (cursor: number, playing: boolean): PlayerState => ({
    ...s,
    cursor,
    status: cursor === last ? "ended" : playing ? "playing" : "paused",
  });
  switch (e.type) {
    case "load":
      return initialPlayer(e.length, s.speed);
    case "play":
      if (s.length === 0 || s.status === "playing") return s;
      if (s.status === "ended") return at(0, true); // replay from the start
      return at(Math.max(0, s.cursor), true); // from idle this shows Beat 0 at once
    case "pause":
      return s.status === "playing" ? { ...s, status: "paused" } : s;
    case "step":
      return s.length === 0 || s.cursor >= last ? s : at(s.cursor + 1, false);
    case "tick":
      return s.status === "playing" ? at(s.cursor + 1, true) : s;
    case "speed":
      return { ...s, speed: e.speed };
    case "seek": {
      if (s.length === 0 || !Number.isFinite(e.cursor)) return s;
      const cursor = Math.trunc(e.cursor);
      if (cursor < 0) return initialPlayer(s.length, s.speed);
      return at(Math.min(cursor, last), s.status === "playing");
    }
  }
}
