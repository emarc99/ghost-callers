import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { normalizeReport } from "./normalize-report.js";

const limits = { maxComplaints: 10, maxComplaintLength: 200 };

describe("normalizeReport", () => {
  it("reads a JSON object with complaints and a summary", () => {
    const raw = JSON.stringify({
      summary: "Menu got me stuck.",
      complaints: [
        { text: "No way back from the send screen.", kind: "No_Way_Back", cites: ["E2"] },
        { text: "Screen too long.", kind: "over_length", cites: ["e5"] },
      ],
    });
    const out = normalizeReport(raw, limits);
    expect(out.summary).toBe("Menu got me stuck.");
    expect(out.complaints).toEqual([
      { id: "C1", text: "No way back from the send screen.", kind: "no_way_back", cites: ["E2"] },
      { id: "C2", text: "Screen too long.", kind: "over_length", cites: ["E5"] },
    ]);
    expect(out.repairs).not.toContain("regex_fallback");
  });

  it("reads a top-level array", () => {
    const out = normalizeReport('[{"text":"Slow reply.","kind":"slow_reply","cites":["E1"]}]', limits);
    expect(out.summary).toBeNull();
    expect(out.complaints).toHaveLength(1);
    expect(out.complaints[0]?.cites).toEqual(["E1"]);
  });

  it("accepts alias keys and notes the repair", () => {
    const raw = JSON.stringify({
      issues: [{ description: "Too deep.", type: "deep_menu", evidence: "E4" }],
    });
    const out = normalizeReport(raw, limits);
    expect(out.complaints).toEqual([{ id: "C1", text: "Too deep.", kind: "deep_menu", cites: ["E4"] }]);
    expect(out.repairs).toContain("alias_key");
  });

  it("finds ids written inside the text", () => {
    const raw = JSON.stringify({ complaints: [{ text: "See E7 and E8 for the delay.", kind: "slow_reply" }] });
    expect(normalizeReport(raw, limits).complaints[0]?.cites).toEqual(["E7", "E8"]);
  });

  it("canonicalizes E 3 and e-3 spellings to E3", () => {
    const raw = JSON.stringify({ complaints: [{ text: "x", cites: ["E 3", "e-3", "e4"] }] });
    expect(normalizeReport(raw, limits).complaints[0]?.cites).toEqual(["E3", "E4"]);
  });

  it("keeps duplicate ids once", () => {
    const raw = JSON.stringify({ complaints: [{ text: "Bad, see E2.", cites: ["E2", "e2"] }] });
    expect(normalizeReport(raw, limits).complaints[0]?.cites).toEqual(["E2"]);
  });

  it("keeps an unknown id such as E99", () => {
    const raw = JSON.stringify({ complaints: [{ text: "Bad.", cites: ["E99"] }] });
    expect(normalizeReport(raw, limits).complaints[0]?.cites).toEqual(["E99"]);
  });

  it("falls back to bullet lines with regex_fallback", () => {
    const raw = "My report:\n- Menu had no back option (E3) kind: no_way_back\n2. Reply was slow E5\nthanks";
    const out = normalizeReport(raw, limits);
    expect(out.repairs).toContain("regex_fallback");
    expect(out.complaints.map((c) => c.id)).toEqual(["C1", "C2"]);
    expect(out.complaints[0]?.kind).toBe("no_way_back");
    expect(out.complaints[0]?.cites).toEqual(["E3"]);
    expect(out.complaints[1]?.cites).toEqual(["E5"]);
  });

  it("gives zero complaints for empty and unreadable replies", () => {
    for (const raw of ["", "   ", "I could not finish, sorry."]) {
      const out = normalizeReport(raw, limits);
      expect(out.complaints).toEqual([]);
      expect(out.repairs).toContain("regex_fallback");
    }
  });

  it("stops at maxComplaints", () => {
    const items = Array.from({ length: 5 }, (_, i) => ({ text: `Problem ${i}`, cites: [`E${i}`] }));
    const out = normalizeReport(JSON.stringify({ complaints: items }), { ...limits, maxComplaints: 2 });
    expect(out.complaints.map((c) => c.text)).toEqual(["Problem 0", "Problem 1"]);
  });

  it("cuts text to maxComplaintLength without dropping an id written past the cut", () => {
    const raw = JSON.stringify({ complaints: [{ text: `${"a".repeat(30)} see E12` }] });
    const out = normalizeReport(raw, { ...limits, maxComplaintLength: 10 });
    expect(out.complaints[0]?.text).toBe("a".repeat(10));
    expect(out.complaints[0]?.cites).toEqual(["E12"]);
  });

  it("numbers complaints C1..Cn in order", () => {
    const items = [{ text: "one" }, { text: "two" }, { text: "three" }];
    const out = normalizeReport(JSON.stringify({ complaints: items }), limits);
    expect(out.complaints.map((c) => c.id)).toEqual(["C1", "C2", "C3"]);
  });
});

// Feature: caller-engine, Property 6: Report citations are copied, never invented or filtered
// Validates: Requirements 18.8, 18.9
describe("normalizeReport citation provenance", () => {
  const idToken = fc
    .tuple(fc.constantFrom("E", "e"), fc.constantFrom("", " ", "-"), fc.nat(9999))
    .map(([letter, sep, n]) => `${letter}${sep}${n}`);
  const word = fc.oneof(idToken, fc.string({ maxLength: 12 }).map((s) => s.replace(/[\\"]/g, "")));
  const text = fc.array(word, { maxLength: 6 }).map((parts) => parts.join(" "));
  const complaint = fc.record(
    {
      text,
      kind: fc.constantFrom("over_length", "no_way_back", "slow_reply"),
      cites: fc.oneof(fc.array(idToken, { maxLength: 4 }), text),
    },
    { requiredKeys: ["text"] },
  );
  const jsonish = fc
    .record({ summary: text, complaints: fc.array(complaint, { maxLength: 5 }) })
    .map((o) => JSON.stringify(o));
  const bulleted = fc.array(text, { maxLength: 5 }).map((lines) => lines.map((l) => `- ${l}`).join("\n"));

  it("never throws and every cited id is a token written in the raw reply", () => {
    fc.assert(
      fc.property(
        fc.oneof(fc.string(), fc.string({ unit: "binary" }), jsonish, bulleted),
        (raw) => {
          const written = new Set(
            [...raw.matchAll(/\bE\s?-?\s?(\d{1,4})\b/gi)].map((m) => `E${m[1] ?? ""}`),
          );
          const out = normalizeReport(raw, limits);
          for (const c of out.complaints) for (const id of c.cites) expect(written.has(id)).toBe(true);
        },
      ),
      { seed: 20260610, numRuns: 100 },
    );
  });

  it("drops an id that only appears through a JSON unicode escape", () => {
    const raw = '{"complaints":[{"text":"x","cites":["\\u0045 3"]}]}';
    expect(normalizeReport(raw, limits).complaints[0]?.cites).toEqual([]);
  });
});
