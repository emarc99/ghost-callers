import type {
  AudioBufferLike,
  AudioContextLike,
  AudioNodeLike,
  AudioParamLike,
  BiquadFilterLike,
  BufferSourceLike,
  GainLike,
  OscillatorLike,
} from "../audio/sound.js";

/**
 * A plain-object `AudioContextLike` that records what the sound engine builds.
 * No DOM and no real audio. Shared by the audio tests.
 */

export interface FakeOscillator extends OscillatorLike {
  /** The frequency the engine assigned (`frequency.value`). */
  readonly hz: number;
  readonly started: readonly (number | undefined)[];
  readonly stopped: readonly (number | undefined)[];
}

export interface FakeAudioContext extends AudioContextLike {
  readonly oscillators: readonly FakeOscillator[];
  readonly gains: readonly GainLike[];
  readonly filters: readonly BiquadFilterLike[];
  readonly bufferSources: readonly BufferSourceLike[];
  /** Total nodes created so far, including the master gain made by `unlock()`. */
  readonly nodeCount: number;
  readonly resumeCalls: number;
  state: string;
}

export interface FakeAudioFactory {
  /** Pass this to `createSoundEngine`. */
  readonly create: () => AudioContextLike;
  /** Every context the factory has made, in order. */
  readonly contexts: readonly FakeAudioContext[];
  /** How many times the factory was called. */
  readonly calls: () => number;
}

function fakeParam(initial = 0): AudioParamLike {
  return {
    value: initial,
    setValueAtTime() {
      return undefined;
    },
    linearRampToValueAtTime() {
      return undefined;
    },
  };
}

function fakeNode(): AudioNodeLike {
  return {
    connect() {
      return undefined;
    },
  };
}

export interface FakeAudioOptions {
  /** State of each new context. Defaults to `"running"`. */
  readonly initialState?: string;
  /** When set, the factory throws this instead of making a context. */
  readonly throwOnCreate?: Error;
  readonly sampleRate?: number;
}

export function createFakeAudioFactory(options: FakeAudioOptions = {}): FakeAudioFactory {
  const contexts: FakeAudioContext[] = [];
  let calls = 0;

  const create = (): AudioContextLike => {
    calls += 1;
    if (options.throwOnCreate !== undefined) throw options.throwOnCreate;

    const oscillators: FakeOscillator[] = [];
    const gains: GainLike[] = [];
    const filters: BiquadFilterLike[] = [];
    const bufferSources: BufferSourceLike[] = [];
    let resumeCalls = 0;
    const sampleRate = options.sampleRate ?? 8000;

    const ctx: FakeAudioContext = {
      currentTime: 0,
      sampleRate,
      destination: fakeNode(),
      state: options.initialState ?? "running",
      get oscillators() {
        return oscillators;
      },
      get gains() {
        return gains;
      },
      get filters() {
        return filters;
      },
      get bufferSources() {
        return bufferSources;
      },
      get nodeCount() {
        return oscillators.length + gains.length + filters.length + bufferSources.length;
      },
      get resumeCalls() {
        return resumeCalls;
      },
      resume() {
        resumeCalls += 1;
        ctx.state = "running";
        return Promise.resolve();
      },
      createOscillator() {
        const frequency = fakeParam();
        const started: (number | undefined)[] = [];
        const stopped: (number | undefined)[] = [];
        const osc: FakeOscillator = {
          type: "sine",
          frequency,
          get hz() {
            return frequency.value;
          },
          started,
          stopped,
          connect() {
            return undefined;
          },
          start(when) {
            started.push(when);
          },
          stop(when) {
            stopped.push(when);
          },
        };
        oscillators.push(osc);
        return osc;
      },
      createGain() {
        const gain: GainLike = { gain: fakeParam(1), connect: () => undefined };
        gains.push(gain);
        return gain;
      },
      createBiquadFilter() {
        const filter: BiquadFilterLike = {
          type: "lowpass",
          frequency: fakeParam(),
          Q: fakeParam(),
          connect: () => undefined,
        };
        filters.push(filter);
        return filter;
      },
      createBuffer(_channels, length) {
        const data = new Float32Array(length);
        const buffer: AudioBufferLike = { getChannelData: () => data };
        return buffer;
      },
      createBufferSource() {
        const source: BufferSourceLike = {
          buffer: null,
          connect: () => undefined,
          start: () => undefined,
          stop: () => undefined,
        };
        bufferSources.push(source);
        return source;
      },
    };
    contexts.push(ctx);
    return ctx;
  };

  return { create, contexts, calls: () => calls };
}
