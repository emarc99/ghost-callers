// Runs every shared property definition against both modes: it must hold on
// fixed mode and find a counterexample on broken mode (Requirements 17.1-17.3).

import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PBT_PARAMS, PROPERTY_DEFS } from "./testing/properties.js";

describe("property suite", () => {
  it("uses one parameter set with seed 919 and 100 runs", () => {
    expect(PBT_PARAMS).toEqual({ seed: 919, numRuns: 100 });
  });

  for (const def of PROPERTY_DEFS) {
    const name = `Property ${def.label ?? def.number}`;

    describe(`${name}: ${def.title}`, () => {
      it(`${name} holds on fixed mode`, async () => {
        await fc.assert(def.build("fixed"), PBT_PARAMS);
      });

      it(`${name} finds a counterexample on broken mode`, async () => {
        const details = await fc.check(def.build("broken"), PBT_PARAMS);
        expect(details.failed).toBe(true);
      });
    });
  }
});
