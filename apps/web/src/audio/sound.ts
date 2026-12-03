import type { AudioConfig } from "../config.js";
import { DTMF_FREQUENCIES, isDtmfKey } from "./dtmf.js";
import type { DtmfKey } from "./dtmf.js";

export type Cue =
  | { readonly kind: "dtmf"; readonly key: DtmfKey }
  | { readonly kind: "click" }
  | { readonly kind: "static" }
  | { readonly kind: "flatline" }
  | { readonly kind: "chime" };

/*
 * The subset of the Web Audio API the engine uses. These are small structural
 * types, so a test can pass a plain-object fake with no DOM, and the browser's
 * real `AudioContext` still satisfies `AudioContextLike`.
 */

export interface AudioParamLike {
  value: number;
  setValueAtTime(value: number, time: number): unknown;
  linearRampToValueAtTime(value: number, time: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike): unknown;
}

export interface SourceNodeLike extends AudioNodeLike {
  start(when?: number): void;
  stop(when?: number): void;
  /** Assigned a callback by the engine; typed loosely so the browser's own event type fits. */
  onended?: unknown;
}

export interface OscillatorLike extends SourceNodeLike {
  type: string;
  readonly frequency: AudioParamLike;
}

export interface GainLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface BiquadFilterLike extends AudioNodeLike {
  type: string;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface AudioBufferLike {
  getChannelData(channel: number): Float32Array;
}

export interface BufferSourceLike extends SourceNodeLike {
  buffer: AudioBufferLike | null;
}

export interface AudioContextLike {
  readonly currentTime: number;
  readonly sampleRate: number;
  readonly destination: AudioNodeLike;
  readonly state: string;
  resume(): Promise<void>;
  createOscillator(): OscillatorLike;
  createGain(): GainLike;
  createBiquadFilter(): BiquadFilterLike;
  createBuffer(channels: number, length: number, sampleRate: number): AudioBufferLike;
  createBufferSource(): BufferSourceLike;
}

export interface SoundEngine {
  /** Call only from a user-gesture handler. Creates the context on the first call, resumes it on every call. */
  unlock(): void;
  readonly unlocked: boolean;
  /** False when the factory threw (no Web Audio); the mute toggle is then disabled. */
  readonly available: boolean;
  readonly muted: boolean;
  setMuted(muted: boolean): void;
  /** No-op while locked, unavailable or muted. */
  play(cue: Cue): void;
  /** Stops sustained sounds (the flatline). Called on mute, run change and tab change. */
  stopAll(): void;
}

/** Attack and release of every tone, in seconds, so a tone never starts or ends with a click. */
const RAMP_S = 0.005;

/** Seed of the static burst, so the same engine always makes the same noise. */
const NOISE_SEED = 0x9bbc0f;

/**
 * Cues for one keypad press. An unmasked press sounds one `dtmf` Cue per DTMF
 * key (characters that are not keypad keys are skipped). A masked press sounds
 * one neutral `click` per character, so the tones never spell out a PIN.
 */
export function pressCues(keys: string, masked: boolean): readonly Cue[] {
  const cues: Cue[] = [];
  for (const character of keys) {
    if (masked) {
      cues.push({ kind: "click" });
    } else if (isDtmfKey(character)) {
      cues.push({ kind: "dtmf", key: character });
    }
  }
  return cues;
}

/** Fill `data` with white noise from a linear congruential generator. Pure and deterministic. */
export function fillWhiteNoise(data: Float32Array, seed: number): void {
  let state = seed >>> 0;
  for (let i = 0; i < data.length; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    data[i] = (state / 0x80000000) - 1;
  }
}

function whiteNoise(ctx: AudioContextLike, durationMs: number): AudioBufferLike {
  const length = Math.max(1, Math.ceil((ctx.sampleRate * durationMs) / 1000));
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  fillWhiteNoise(buffer.getChannelData(0), NOISE_SEED);
  return buffer;
}

/** A gain node that ramps up over the attack, holds, then ramps down over the release. */
function envelope(ctx: AudioContextLike, master: GainLike, startS: number, durationS: number): GainLike {
  const ramp = Math.min(RAMP_S, durationS / 2);
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, startS);
  gain.gain.linearRampToValueAtTime(1, startS + ramp);
  gain.gain.setValueAtTime(1, startS + durationS - ramp);
  gain.gain.linearRampToValueAtTime(0, startS + durationS);
  gain.connect(master);
  return gain;
}

/** Sine oscillators summed through one enveloped gain. */
function tone(
  ctx: AudioContextLike,
  master: GainLike,
  frequencies: readonly number[],
  startS: number,
  durationS: number,
): OscillatorLike[] {
  const gain = envelope(ctx, master, startS, durationS);
  const oscillators: OscillatorLike[] = [];
  for (const hz of frequencies) {
    const osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.value = hz;
    osc.connect(gain);
    osc.start(startS);
    osc.stop(startS + durationS + RAMP_S);
    oscillators.push(osc);
  }
  return oscillators;
}

function schedule(
  ctx: AudioContextLike,
  master: GainLike,
  noise: AudioBufferLike | null,
  cue: Cue,
  config: AudioConfig,
  sustained: Set<SourceNodeLike>,
): void {
  const now = ctx.currentTime;
  switch (cue.kind) {
    case "dtmf":
      tone(ctx, master, DTMF_FREQUENCIES[cue.key], now, config.dtmfMs / 1000);
      return;
    case "click":
      tone(ctx, master, [config.clickHz], now, config.clickMs / 1000);
      return;
    case "static": {
      if (noise === null) return;
      const durationS = config.staticMs / 1000;
      const gain = envelope(ctx, master, now, durationS);
      const filter = ctx.createBiquadFilter();
      filter.type = "bandpass";
      filter.frequency.value = config.staticBandHz;
      filter.Q.value = config.staticQ;
      filter.connect(gain);
      const source = ctx.createBufferSource();
      source.buffer = noise;
      source.connect(filter);
      source.start(now);
      source.stop(now + durationS + RAMP_S);
      return;
    }
    case "flatline": {
      for (const osc of tone(ctx, master, [config.flatlineHz], now, config.flatlineMs / 1000)) {
        sustained.add(osc);
        osc.onended = () => sustained.delete(osc);
      }
      return;
    }
    case "chime": {
      const noteS = config.chimeNoteMs / 1000;
      config.chimeHz.forEach((hz, index) => {
        tone(ctx, master, [hz], now + index * noteS, noteS);
      });
      return;
    }
  }
}

export function createSoundEngine(createContext: () => AudioContextLike, config: AudioConfig): SoundEngine {
  let ctx: AudioContextLike | null = null;
  let master: GainLike | null = null;
  let noise: AudioBufferLike | null = null;
  let available = true;
  let muted = false;
  const sustained = new Set<SourceNodeLike>();

  const stopAll = (): void => {
    for (const node of sustained) {
      try {
        node.stop();
      } catch {
        // Already stopped.
      }
    }
    sustained.clear();
  };

  return {
    unlock() {
      if (!available) return;
      let current = ctx;
      if (current === null) {
        try {
          current = createContext(); // the only call site of the factory
          const gain = current.createGain();
          gain.gain.value = config.gain;
          gain.connect(current.destination);
          master = gain;
          noise = whiteNoise(current, config.staticMs);
          ctx = current;
        } catch {
          available = false;
          ctx = null;
          master = null;
          noise = null;
          return;
        }
      }
      if (current.state === "suspended") {
        try {
          void Promise.resolve(current.resume()).catch(() => undefined);
        } catch {
          // A failed resume leaves the engine silent until the next gesture.
        }
      }
    },
    get unlocked() {
      return ctx !== null;
    },
    get available() {
      return available;
    },
    get muted() {
      return muted;
    },
    setMuted(value) {
      muted = value;
      if (value) stopAll();
    },
    play(cue) {
      if (ctx === null || master === null || muted) return;
      try {
        schedule(ctx, master, noise, cue, config, sustained);
      } catch {
        // A cue must never break the page.
      }
    },
    stopAll,
  };
}

export const browserAudioContext: () => AudioContextLike = () => new AudioContext();
