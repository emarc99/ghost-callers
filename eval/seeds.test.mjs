// Offline tests for the seed probe. No network, no LLM.
//
// The probe predicts drops by replaying the phone's PRNG. These tests check that prediction against
// the real session code, so a change to the phone's draw order fails here instead of silently
// picking seeds that no longer do what their slot says.

import { beforeAll, describe, expect, it } from "vitest";
import { personaPhoneConfig } from "@ghost-callers/callers";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { dial, redial, sendInput } from "@ghost-callers/phone";
import { ok } from "@ghost-callers/protocol";
import { DEFAULT_SEED_PLAN, SERVICE_CODE, dropPattern, happyPath, pinRequests, selectSeeds } from "./seeds.mjs";

let personas;
beforeAll(async () => {
  const loaded = await loadPersonas();
  if (!loaded.ok) throw new Error("personas did not load");
  personas = Object.fromEntries(loaded.value.map((p) => [p.id, p]));
});

/** A gateway that always answers with an open screen, so only the phone's own draws decide drops. */
const openGateway = {
  send: async () =>
    ok({ httpReply: { status: 200, contentType: "text/plain", body: "CON Welcome\n1. Next\n0. Back" }, serverMs: 1 }),
};

/** Drives the real phone for `requests` requests, redialling after a drop, and returns each request's drop flag. */
async function realDrops(persona, seed, requests) {
  const config = personaPhoneConfig(persona, { seed, serviceCode: SERVICE_CODE });
  const flags = [];
  let outcome = await dial(config, openGateway);
  for (;;) {
    if (!outcome.ok) throw new Error(`phone refused: ${outcome.error.code}`);
    flags.push(outcome.value.record.dropped);
    if (flags.length >= requests) return flags;
    const { state } = outcome.value;
    outcome = state.status === "open" ? await sendInput(state, "1", openGateway) : await redial(state, openGateway);
  }
}

describe("dropPattern matches the real phone", () => {
  for (const id of ["mama-ngozi", "musa", "chidi"]) {
    it(`agrees with dial/sendInput/redial for ${id} on seeds 1 to 60`, async () => {
      const persona = personas[id];
      const network = personaPhoneConfig(persona, { seed: 1, serviceCode: SERVICE_CODE }).network;
      for (let seed = 1; seed <= 60; seed += 1) {
        expect(dropPattern(network, seed, 30), `${id} seed ${seed}`).toEqual(await realDrops(persona, seed, 30));
      }
    });
  }

  it("rejects a seed the phone would reject", () => {
    const network = personaPhoneConfig(personas["musa"], { seed: 1, serviceCode: SERVICE_CODE }).network;
    expect(() => dropPattern(network, -1, 3)).toThrow();
    expect(() => dropPattern(network, 1.5, 3)).toThrow();
  });
});

describe("pinRequests", () => {
  it("counts the PIN request from the engine, per caller and per bank", () => {
    // Musa and Chidi go straight to the transfer. Mama Ngozi checks her balance first (2 more requests).
    expect(pinRequests(personas["musa"])).toEqual({ broken: 7, fixed: 5 });
    expect(pinRequests(personas["chidi"])).toEqual({ broken: 7, fixed: 5 });
    expect(pinRequests(personas["mama-ngozi"])).toEqual({ broken: 9, fixed: 7 });
  });

  it("finds the PIN after the longer broken menu, not at a fixed position", () => {
    const broken = happyPath(personas["musa"], "broken");
    const fixed = happyPath(personas["musa"], "fixed");
    expect(broken.inputs.at(-1)).toBe("1234");
    expect(fixed.inputs.at(-1)).toBe("1234");
    expect(broken.inputs.length).toBeGreaterThan(fixed.inputs.length);
  });

  it("fails loudly when a persona's goal cannot be reached", () => {
    const stuck = { ...personas["musa"], goal: { ...personas["musa"].goal, successText: "No such text" } };
    expect(() => happyPath(stuck, "broken")).toThrow(/does not reach its goal/);
  });
});

describe("selectSeeds", () => {
  it("gives Musa a seed that drops only on the broken PIN step, then runs clean through the redial", () => {
    const musa = personas["musa"];
    const [first] = selectSeeds(musa, 1);
    expect(first.slot).toBe("double-charge");
    const network = personaPhoneConfig(musa, { seed: first.seed, serviceCode: SERVICE_CODE }).network;
    const pin = pinRequests(musa);
    const drops = dropPattern(network, first.seed, 2 * pin.broken + 2);
    const dropped = drops.flatMap((d, i) => (d ? [i] : []));
    // Step 7 is Musa's broken PIN (his goal has no balance check, so it is not step 9).
    expect(dropped).toEqual([pin.broken]);
    // The fixed bank's whole path is clean too, so his fixed run finishes.
    expect(drops.slice(0, pin.fixed + 1).some(Boolean)).toBe(false);
  });

  it("gives Mama Ngozi a seed that drops on her broken PIN step (step 9) and one that stays clean", () => {
    const mama = personas["mama-ngozi"];
    const network = personaPhoneConfig(mama, { seed: 1, serviceCode: SERVICE_CODE }).network;
    const seeds = selectSeeds(mama, 2);
    expect(seeds.map((s) => s.slot)).toEqual(DEFAULT_SEED_PLAN["mama-ngozi"]);
    const [clean, drop] = seeds;
    expect(dropPattern(network, clean.seed, 10).some(Boolean)).toBe(false);
    expect(dropPattern(network, drop.seed, 10).flatMap((d, i) => (d ? [i] : []))).toEqual([9]);
    // Her fixed path is clean for both, so she rests in peace on the fixed bank.
    for (const { seed } of seeds) expect(dropPattern(network, seed, 8).some(Boolean)).toBe(false);
  });

  it("picks only clean seeds for Chidi", () => {
    const chidi = personas["chidi"];
    const network = personaPhoneConfig(chidi, { seed: 1, serviceCode: SERVICE_CODE }).network;
    for (const { seed, slot } of selectSeeds(chidi, 2)) {
      expect(slot).toBe("clean");
      expect(dropPattern(network, seed, 8).some(Boolean)).toBe(false);
    }
  });

  it("returns distinct seeds, is deterministic, and defaults extra seeds to clean", () => {
    const musa = personas["musa"];
    const four = selectSeeds(musa, 4);
    expect(new Set(four.map((s) => s.seed)).size).toBe(4);
    expect(four.slice(2).every((s) => s.slot === "clean")).toBe(true);
    expect(selectSeeds(musa, 4)).toEqual(four);
    // Asking for fewer seeds keeps the same leading seeds.
    expect(selectSeeds(musa, 2)).toEqual(four.slice(0, 2));
  });

  it("refuses a double-charge slot for a caller who does not redial", () => {
    expect(() => selectSeeds(personas["chidi"], 1, { chidi: ["double-charge"] })).toThrow(/does not redial/);
  });

  it("refuses an unknown slot", () => {
    expect(() => selectSeeds(personas["chidi"], 1, { chidi: ["haunted"] })).toThrow(/Unknown seed slot/);
  });
});
