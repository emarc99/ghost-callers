import { describe, expect, it } from "vitest";
import { PLANTED_BUGS } from "./bugs.js";

describe("PLANTED_BUGS", () => {
  it("has 8 entries with 8 distinct kinds", () => {
    expect(PLANTED_BUGS).toHaveLength(8);
    expect(new Set(PLANTED_BUGS.map((b) => b.kind)).size).toBe(8);
  });

  it("is frozen", () => {
    expect(Object.isFrozen(PLANTED_BUGS)).toBe(true);
  });
});
