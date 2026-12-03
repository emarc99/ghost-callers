import { describe, expect, it } from "vitest";
import { formatNaira } from "./format.js";

describe("formatNaira", () => {
  it.each([
    [0, "NGN 0"],
    [5, "NGN 5"],
    [5000, "NGN 5,000"],
    [50000, "NGN 50,000"],
    [1234567, "NGN 1,234,567"],
  ])("formats %i as %s", (amount, expected) => {
    expect(formatNaira(amount)).toBe(expected);
  });
});
