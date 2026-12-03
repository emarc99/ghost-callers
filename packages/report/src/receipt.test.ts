import { describe, expect, it } from "vitest";
import type { EvidenceItem } from "@ghost-callers/evidence";
import { formatBugReceiptMarkdown } from "./receipt.js";
import { makeHaunting, makeStep, makeTrace } from "./testing/receipt-fixtures.js";

const SIGN_OFF = "Found by Ghost Callers. No receipt, no haunting.";

function overLength(id: string, stepIndex: number, summary: string): EvidenceItem {
  return { id, kind: "over_length", stepIndex, sessionId: "s1", summary, length: 200, limit: 182, encoding: "gsm7" };
}

function basicTrace(screen = "Enter your PIN:") {
  return makeTrace([
    makeStep(0, { sessionId: "s1", input: "", screenText: "Welcome\n1. Send money" }),
    makeStep(1, { sessionId: "s1", input: "1", screenText: "Enter account" }),
    makeStep(2, { sessionId: "s1", input: "0000000001", screenText: "Enter amount" }),
    makeStep(3, { sessionId: "s1", input: "1234", screenText: screen, elapsedSessionMs: 12345 }),
    makeStep(4, { sessionId: "s1", input: "9", screenText: "Later screen", elapsedSessionMs: 20000 }),
  ]);
}

describe("formatBugReceiptMarkdown", () => {
  const trace = basicTrace();
  const haunting = makeHaunting(
    [overLength("E3", 3, "Reply was 200 characters"), overLength("E5", 3, "Second finding")],
    "The screen was too long.\nI could not read it.",
  );
  const md = formatBugReceiptMarkdown(haunting, trace);
  const lines = md.split("\n");

  it("starts with the level-2 heading and ends with the sign-off (13.2)", () => {
    expect(lines[0]).toBe("## over_length: Reply was 200 characters");
    expect(lines[lines.length - 1]).toBe(SIGN_OFF);
  });

  it("lists persona, phone, service code and seed (13.3)", () => {
    expect(md).toContain("- Caller: mama-ngozi");
    expect(md).toContain("- Phone number: +2348000000001");
    expect(md).toContain("- Service code: *919#");
    expect(md).toContain("- Seed: 42");
  });

  it("writes the dial chain up to the anchor with **** for the PIN (13.4, 13.7)", () => {
    expect(md).toContain("- Dial chain: *919# → 1 → 0000000001 → ****");
    expect(md).not.toContain("→ 9");
  });

  it("writes elapsed time with one decimal (13.4)", () => {
    expect(md).toContain("- Elapsed session time: 12.3 s");
  });

  it("includes the anchor screen text in a fence (13.3)", () => {
    expect(md).toContain("```\nEnter your PIN:\n```");
  });

  it("lists one line per evidence item (13.3)", () => {
    expect(md).toContain("- E3 over_length: Reply was 200 characters");
    expect(md).toContain("- E5 over_length: Second finding");
  });

  it("quotes the complaint under Caller's words (13.3)", () => {
    expect(md).toContain("Caller's words\n\n> The screen was too long.\n> I could not read it.\n\n" + SIGN_OFF);
  });

  it("has no Ledger proof section without double_charge", () => {
    expect(md).not.toContain("Ledger proof");
  });

  it("is deterministic (13.1)", () => {
    expect(formatBugReceiptMarkdown(haunting, trace)).toBe(md);
  });
});

describe("PIN masking", () => {
  it("masks the PIN in screen text, summaries and complaint text (13.7)", () => {
    const trace = basicTrace("Your PIN 1234 was accepted");
    const h = makeHaunting(
      [overLength("E1", 3, "Screen showed PIN 1234 back")],
      "It printed my PIN 1234 on screen.",
    );
    const md = formatBugReceiptMarkdown(h, trace);
    expect(md).not.toContain("1234");
    expect(md).toContain("## over_length: Screen showed PIN **** back");
    expect(md).toContain("- E1 over_length: Screen showed PIN **** back");
    expect(md).toContain("Your PIN **** was accepted");
    expect(md).toContain("> It printed my PIN **** on screen.");
  });

  it("does not mask a longer digit run that merely contains the PIN", () => {
    const trace = basicTrace("Ref 912345 ok");
    const md = formatBugReceiptMarkdown(makeHaunting([overLength("E1", 3, "x")], "y"), trace);
    expect(md).toContain("Ref 912345 ok");
  });
});

describe("backtick fence", () => {
  it("uses a fence of at least six backticks around a run of five (13.6)", () => {
    const screen = "a `````b````` c";
    const trace = basicTrace(screen);
    const md = formatBugReceiptMarkdown(makeHaunting([overLength("E1", 3, "x")], "y"), trace);
    const fenceLines = md.split("\n").filter((l) => /^`{3,}$/.test(l));
    expect(fenceLines).toHaveLength(2);
    expect(fenceLines[0]!.length).toBeGreaterThanOrEqual(6);
    expect(fenceLines[1]).toBe(fenceLines[0]);
    expect(md).toContain(screen);
  });
});

describe("double_charge Ledger proof", () => {
  it("lists each debit with NGN 5,000 and no naira sign (13.5, 13.8)", () => {
    const trace = basicTrace();
    const item: EvidenceItem = {
      id: "E7",
      kind: "double_charge",
      stepIndex: 3,
      sessionId: "s1",
      summary: "Two debits of the same transfer",
      debits: [
        { id: "D1", phoneNumber: "+2348000000001", recipientAccount: "0000000001", amountNaira: 5000, sessionId: "s1" },
        { id: "D2", phoneNumber: "+2348000000001", recipientAccount: "0000000001", amountNaira: 5000, sessionId: "s2" },
      ],
    };
    const md = formatBugReceiptMarkdown(makeHaunting([item], "I was charged twice."), trace);
    expect(md).toContain("Ledger proof:");
    expect(md).toContain("- D1: NGN 5,000 to 0000000001 in session s1");
    expect(md).toContain("- D2: NGN 5,000 to 0000000001 in session s2");
    expect(md).not.toContain("₦");
  });
});
