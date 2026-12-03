import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { UI_CONFIG } from "../config.js";
import { createFakeAudioFactory } from "../testing/fakeAudio.js";
import { DTMF_COLS, DTMF_FREQUENCIES, DTMF_ROWS, isDtmfKey } from "./dtmf.js";
import type { DtmfKey } from "./dtmf.js";
import { createSoundEngine, pressCues } from "./sound.js";
import type { Cue } from "./sound.js";

const PROPERTY_PARAMS = { seed: 919, numRuns: 100 } as const;

/** The keypad as printed: three columns, four rows. */
const KEYPAD: readonly (readonly DtmfKey[])[] = [
  ["1", "2", "3"],
  ["4", "5", "6"],
  ["7", "8", "9"],
  ["*", "0", "#"],
];
const ALL_KEYS: readonly DtmfKey[] = KEYPAD.flat();

const dtmfKeyArb = fc.constantFrom(...ALL_KEYS);
/** One of every Cue kind, so a loop over it touches every synthesis path. */
const ALL_CUES: readonly Cue[] = [
  { kind: "dtmf", key: "5" },
  { kind: "click" },
  { kind: "static" },
  { kind: "flatline" },
  { kind: "chime" },
];
const cueArb: fc.Arbitrary<Cue> = fc.oneof(
  dtmfKeyArb.map((key): Cue => ({ kind: "dtmf", key })),
  fc.constantFrom<Cue[]>({ kind: "click" }, { kind: "static" }, { kind: "flatline" }, { kind: "chime" }),
);
type Op =
  | { readonly op: "unlock" }
  | { readonly op: "stopAll" }
  | { readonly op: "mute"; readonly muted: boolean }
  | { readonly op: "play"; readonly cue: Cue };
const opArb: fc.Arbitrary<Op> = fc.oneof(
  fc.constant<Op>({ op: "unlock" }),
  fc.constant<Op>({ op: "stopAll" }),
  fc.boolean().map((muted): Op => ({ op: "mute", muted })),
  cueArb.map((cue): Op => ({ op: "play", cue })),
);

/** Keypad keys mixed with characters that are not keypad keys. */
const mixedKeysArb = fc.string({ unit: fc.constantFrom(...ALL_KEYS, "a", "Z", " ", "+", "Ù£", "ðŸ˜€"), maxLength: 30 });

describe("DTMF table", () => {
  it("has exactly the twelve keypad keys", () => {
    expect(Object.keys(DTMF_FREQUENCIES).sort()).toEqual([...ALL_KEYS].sort());
    expect(Object.keys(DTMF_FREQUENCIES)).toHaveLength(12);
  });

  it("maps the keys the design names to their ITU-T Q.23 pairs", () => {
    expect(DTMF_FREQUENCIES["1"]).toEqual([697, 1209]);
    expect(DTMF_FREQUENCIES["0"]).toEqual([941, 1336]);
    expect(DTMF_FREQUENCIES["*"]).toEqual([941, 1209]);
    expect(DTMF_FREQUENCIES["#"]).toEqual([941, 1477]);
  });

  it("uses the Q.23 row and column groups", () => {
    expect([...DTMF_ROWS]).toEqual([697, 770, 852, 941]);
    expect([...DTMF_COLS]).toEqual([1209, 1336, 1477]);
  });

  it("isDtmfKey is true for exactly the twelve keys", () => {
    for (const key of ALL_KEYS) expect(isDtmfKey(key)).toBe(true);
    for (const other of ["", "a", "10", "12", " ", "A", "toString", "__proto__", "constructor"]) {
      expect(isDtmfKey(other)).toBe(false);
    }
  });

  // Feature: brick-phone-ui, Property 9: DTMF follows ITU-T Q.23
  // **Validates: Requirements 11.7, 14.1, 16.2**
  it("Property 9: each key sounds its keypad row tone and column tone", () => {
    fc.assert(
      fc.property(dtmfKeyArb, (key) => {
        const rowIndex = KEYPAD.findIndex((row) => row.includes(key));
        const colIndex = (KEYPAD[rowIndex] ?? []).indexOf(key);
        expect(DTMF_FREQUENCIES[key]).toEqual([DTMF_ROWS[rowIndex], DTMF_COLS[colIndex]]);
      }),
      PROPERTY_PARAMS,
    );
  });

  // Feature: brick-phone-ui, Property 9: DTMF follows ITU-T Q.23
  // **Validates: Requirements 11.7, 14.1, 16.2**
  it("Property 9: isDtmfKey accepts a string exactly when it is one of the twelve keys", () => {
    fc.assert(
      fc.property(fc.oneof(dtmfKeyArb, fc.string({ maxLength: 3 })), (value) => {
        expect(isDtmfKey(value)).toBe((ALL_KEYS as readonly string[]).includes(value));
      }),
      PROPERTY_PARAMS,
    );
  });
});

describe("pressCues", () => {
  it("gives one dtmf Cue per key, in order, when unmasked", () => {
    expect(pressCues("*919#", false)).toEqual([
      { kind: "dtmf", key: "*" },
      { kind: "dtmf", key: "9" },
      { kind: "dtmf", key: "1" },
      { kind: "dtmf", key: "9" },
      { kind: "dtmf", key: "#" },
    ]);
  });

  it("skips characters that are not keypad keys when unmasked", () => {
    expect(pressCues("1a 2", false)).toEqual([
      { kind: "dtmf", key: "1" },
      { kind: "dtmf", key: "2" },
    ]);
    expect(pressCues("", false)).toEqual([]);
  });

  it("gives one click Cue per character and no dtmf Cue when masked", () => {
    expect(pressCues("1234", true)).toEqual([
      { kind: "click" },
      { kind: "click" },
      { kind: "click" },
      { kind: "click" },
    ]);
    expect(pressCues("", true)).toEqual([]);
  });

  // Feature: brick-phone-ui, Property 9: DTMF follows ITU-T Q.23
  // **Validates: Requirements 11.7, 14.1, 16.2**
  it("Property 9: unmasked cues are the keypad keys of the input in order", () => {
    fc.assert(
      fc.property(mixedKeysArb, (keys) => {
        const cues = pressCues(keys, false);
        const expected = [...keys].filter(isDtmfKey);
        expect(cues).toEqual(expected.map((key) => ({ kind: "dtmf", key })));
      }),
      PROPERTY_PARAMS,
    );
  });

  // Feature: brick-phone-ui, Property 9: DTMF follows ITU-T Q.23
  // **Validates: Requirements 11.7, 14.1, 16.2**
  it("Property 9: a masked press is one click per character and never a dtmf Cue", () => {
    fc.assert(
      fc.property(mixedKeysArb, (keys) => {
        const cues = pressCues(keys, true);
        expect(cues).toHaveLength([...keys].length);
        expect(cues.every((cue) => cue.kind === "click")).toBe(true);
      }),
      PROPERTY_PARAMS,
    );
  });
});

describe("dtmf Cue synthesis", () => {
  it("creates two oscillators at the key's two frequencies once unlocked", () => {
    const factory = createFakeAudioFactory();
    const engine = createSoundEngine(factory.create, UI_CONFIG.audio);
    engine.unlock();
    engine.play({ kind: "dtmf", key: "1" });

    const ctx = factory.contexts[0];
    expect(ctx?.oscillators.map((osc) => osc.hz)).toEqual([697, 1209]);
    expect(ctx?.oscillators.every((osc) => osc.type === "sine")).toBe(true);
  });

  // Feature: brick-phone-ui, Property 9: DTMF follows ITU-T Q.23
  // **Validates: Requirements 11.7, 14.1, 16.2**
  it("Property 9: every key creates exactly its row and column oscillators", () => {
    fc.assert(
      fc.property(dtmfKeyArb, (key) => {
        const factory = createFakeAudioFactory();
        const engine = createSoundEngine(factory.create, UI_CONFIG.audio);
        engine.unlock();
        engine.play({ kind: "dtmf", key });

        const [low, high] = DTMF_FREQUENCIES[key];
        const oscillators = factory.contexts[0]?.oscillators ?? [];
        expect(oscillators.map((osc) => osc.hz)).toEqual([low, high]);
        expect(oscillators.every((osc) => osc.started.length === 1 && osc.stopped.length === 1)).toBe(true);
      }),
      PROPERTY_PARAMS,
    );
  });

  it("a masked press never creates a DTMF-frequency oscillator", () => {
    const factory = createFakeAudioFactory();
    const engine = createSoundEngine(factory.create, UI_CONFIG.audio);
    engine.unlock();
    for (const cue of pressCues("0451", true)) engine.play(cue);

    const dtmfHz = new Set<number>([...DTMF_ROWS, ...DTMF_COLS]);
    const oscillators = factory.contexts[0]?.oscillators ?? [];
    expect(oscillators).toHaveLength(4);
    expect(oscillators.every((osc) => osc.hz === UI_CONFIG.audio.clickHz && !dtmfHz.has(osc.hz))).toBe(true);
  });
});

describe("AudioContext gating and mute", () => {
  const newEngine = (options?: Parameters<typeof createFakeAudioFactory>[0]) => {
    const factory = createFakeAudioFactory(options);
    return { factory, engine: createSoundEngine(factory.create, UI_CONFIG.audio) };
  };

  it("creates no context before unlock()", () => {
    const { factory, engine } = newEngine();
    expect(factory.calls()).toBe(0);
    expect(engine.unlocked).toBe(false);
    expect(engine.available).toBe(true);
  });

  it("play before unlock() creates no node and no context", () => {
    const { factory, engine } = newEngine();
    for (const cue of ALL_CUES) engine.play(cue);
    expect(factory.calls()).toBe(0);
    expect(factory.contexts).toHaveLength(0);
  });

  it("repeated unlock() calls create one context", () => {
    const { factory, engine } = newEngine();
    engine.unlock();
    engine.unlock();
    engine.unlock();
    expect(factory.calls()).toBe(1);
    expect(factory.contexts).toHaveLength(1);
    expect(engine.unlocked).toBe(true);
  });

  it("calls resume() on each unlock() while the context is suspended", () => {
    const { factory, engine } = newEngine({ initialState: "suspended" });
    engine.unlock();
    const ctx = factory.contexts[0];
    expect(ctx?.resumeCalls).toBe(1);

    // The browser can suspend the context again; the next gesture resumes it.
    if (ctx !== undefined) ctx.state = "suspended";
    engine.unlock();
    expect(ctx?.resumeCalls).toBe(2);
    expect(factory.calls()).toBe(1);

    // A running context is not resumed again.
    engine.unlock();
    expect(ctx?.resumeCalls).toBe(2);
  });

  it("does not call resume() on a context that is already running", () => {
    const { factory, engine } = newEngine({ initialState: "running" });
    engine.unlock();
    engine.unlock();
    expect(factory.contexts[0]?.resumeCalls).toBe(0);
  });

  it("creates nodes for a cue once unlocked and unmuted", () => {
    const { factory, engine } = newEngine();
    engine.unlock();
    const ctx = factory.contexts[0];
    const before = ctx?.nodeCount ?? 0;
    engine.play({ kind: "click" });
    expect(ctx?.nodeCount ?? 0).toBeGreaterThan(before);
  });

  it("play creates no node while muted", () => {
    const { factory, engine } = newEngine();
    engine.unlock();
    engine.setMuted(true);
    const ctx = factory.contexts[0];
    const before = ctx?.nodeCount ?? 0;
    for (const cue of ALL_CUES) engine.play(cue);
    expect(ctx?.nodeCount).toBe(before);

    engine.setMuted(false);
    engine.play({ kind: "click" });
    expect(ctx?.nodeCount ?? 0).toBeGreaterThan(before);
  });

  it("setMuted(true) stops a running flatline", () => {
    const { factory, engine } = newEngine();
    engine.unlock();
    engine.play({ kind: "flatline" });
    const osc = factory.contexts[0]?.oscillators[0];
    expect(osc?.hz).toBe(UI_CONFIG.audio.flatlineHz);
    // The scheduled end of the tone is the only stop call so far.
    expect(osc?.stopped).toHaveLength(1);

    engine.setMuted(true);
    expect(osc?.stopped).toHaveLength(2);
    expect(osc?.stopped[1]).toBeUndefined();

    // Nothing left to stop: a second mute or stopAll() does not stop it again.
    engine.setMuted(true);
    engine.stopAll();
    expect(osc?.stopped).toHaveLength(2);
  });

  it("stopAll() stops a running flatline without muting", () => {
    const { factory, engine } = newEngine();
    engine.unlock();
    engine.play({ kind: "flatline" });
    const osc = factory.contexts[0]?.oscillators[0];
    engine.stopAll();
    expect(osc?.stopped).toHaveLength(2);
    expect(engine.muted).toBe(false);
  });

  it("a throwing factory leaves available false and stays silent without throwing", () => {
    const { factory, engine } = newEngine({ throwOnCreate: new Error("no Web Audio") });
    expect(() => engine.unlock()).not.toThrow();
    expect(engine.available).toBe(false);
    expect(engine.unlocked).toBe(false);

    expect(() => {
      engine.unlock();
      for (const cue of ALL_CUES) engine.play(cue);
      engine.setMuted(true);
      engine.setMuted(false);
      engine.stopAll();
    }).not.toThrow();
    expect(engine.available).toBe(false);
    expect(engine.unlocked).toBe(false);
    expect(factory.contexts).toHaveLength(0);
    // The factory is not retried after it failed.
    expect(factory.calls()).toBe(1);
  });

  // Feature: brick-phone-ui, Property 10: Sound waits for a gesture and obeys mute
  // **Validates: Requirements 14.3, 14.4, 14.5, 14.6, 14.7**
  it("Property 10: no node is created while locked, muted or unavailable", () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), fc.array(opArb, { maxLength: 40 }), (throws, suspended, ops) => {
        const factory = createFakeAudioFactory({
          ...(throws ? { throwOnCreate: new Error("no Web Audio") } : {}),
          initialState: suspended ? "suspended" : "running",
        });
        const engine = createSoundEngine(factory.create, UI_CONFIG.audio);
        const nodes = () => factory.contexts.reduce((sum, ctx) => sum + ctx.nodeCount, 0);

        let attempted = false;
        let muted = false;
        for (const op of ops) {
          const before = nodes();
          switch (op.op) {
            case "unlock":
              engine.unlock();
              attempted = true;
              break;
            case "mute":
              engine.setMuted(op.muted);
              muted = op.muted;
              break;
            case "stopAll":
              engine.stopAll();
              break;
            case "play": {
              engine.play(op.cue);
              const audible = attempted && !muted && !throws;
              if (audible) {
                expect(nodes()).toBeGreaterThan(before);
              } else {
                expect(nodes()).toBe(before);
              }
              break;
            }
          }
          // Only unlock() creates a context, and at most one, and never when the factory throws.
          expect(factory.contexts.length).toBeLessThanOrEqual(1);
          expect(factory.calls()).toBeLessThanOrEqual(1);
          expect(factory.calls()).toBe(attempted ? 1 : 0);
          expect(engine.unlocked).toBe(attempted && !throws);
          expect(engine.available).toBe(!(throws && attempted));
          expect(engine.muted).toBe(muted);
          // Locked, muted or unavailable: anything that is not unlock() adds no node.
          if (op.op !== "unlock" && op.op !== "play") expect(nodes()).toBe(before);
        }

        // Muting always leaves a running flatline stopped.
        const ctx = factory.contexts[0];
        if (ctx !== undefined && muted) {
          for (const osc of ctx.oscillators.filter((o) => o.hz === UI_CONFIG.audio.flatlineHz)) {
            expect(osc.stopped.length).toBeGreaterThanOrEqual(1);
          }
        }
        // While suspended and never resumed, only unlock() resumes it.
        if (ctx !== undefined && suspended) {
          expect(ctx.resumeCalls).toBeLessThanOrEqual(ops.filter((o) => o.op === "unlock").length);
        }
      }),
      PROPERTY_PARAMS,
    );
  });
});
