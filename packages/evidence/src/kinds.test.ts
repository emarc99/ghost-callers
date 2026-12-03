import { describe, expect, it } from "vitest";
import { EVIDENCE_KINDS, isEvidenceKind } from "./kinds.js";

describe("isEvidenceKind", () => {
  it("is true for each of the ten kinds", () => {
    expect(EVIDENCE_KINDS).toHaveLength(10);
    for (const kind of EVIDENCE_KINDS) {
      expect(isEvidenceKind(kind)).toBe(true);
    }
  });

  it("is false for other strings", () => {
    expect(isEvidenceKind("confusing_wording")).toBe(false);
    expect(isEvidenceKind("")).toBe(false);
    expect(isEvidenceKind("OVER_LENGTH")).toBe(false);
  });
});
