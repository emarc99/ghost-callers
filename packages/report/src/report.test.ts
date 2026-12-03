import { describe, expect, it } from "vitest";
import { collectEvidence } from "@ghost-callers/evidence";
import { applyGuard } from "@ghost-callers/guard";
import { buildReport } from "./report.js";
import {
  brokenSuccessTrace,
  complaint,
  debit,
  fixedSuccessTrace,
  persona,
  pinTimeoutTrace,
  reportInput,
  trace,
  records,
  MAIN,
  PIN,
} from "./testing/report-fixtures.js";

describe("buildReport", () => {
  const broken = reportInput(brokenSuccessTrace(), (id) => [
    complaint("C1", "pin_exposed", [id("pin_exposed")], "My PIN was on the screen."),
    complaint("C2", "confusing_wording", [], "The wording confused me."),
  ]);

  it("counts hauntings and whispers and copies the trace facts", () => {
    const report = buildReport(broken);
    expect(report.schemaVersion).toBe(1);
    expect(report.hauntings).toBe(1);
    expect(report.whispers).toBe(1);
    expect(report.goalReached).toBe(true);
    expect(report.outcome).toBe("goal_reached");
    expect(report.evidence.map((e) => e.kind)).toEqual(
      expect.arrayContaining(["pin_exposed", "no_way_back", "deep_menu"]),
    );
  });

  it("sets ledgerDebits to null without a snapshot and to the list with one", () => {
    expect(buildReport(broken).ledgerDebits).toBeNull();
    const debits = [debit("D1"), debit("D2")];
    const withLedger = buildReport(
      reportInput(brokenSuccessTrace(), (id) => [complaint("C1", "double_charge", [id("double_charge")])], {
        ledgerDebits: debits,
      }),
    );
    expect(withLedger.ledgerDebits).toEqual(debits);
    expect(withLedger.evidence.some((e) => e.kind === "double_charge")).toBe(true);
    expect(buildReport(reportInput(fixedSuccessTrace(), [], { ledgerDebits: [] })).ledgerDebits).toEqual([]);
  });

  it("survives a JSON round trip unchanged", () => {
    const report = buildReport(broken);
    expect(JSON.parse(JSON.stringify(report))).toEqual(report);
  });

  it("drops query and userinfo from the target url", () => {
    const report = buildReport({
      ...broken,
      target: { serviceCode: "*919#", url: "http://user:pw@localhost:8787/ussd?mode=broken#x", mode: "broken" },
    });
    expect(report.target.url).toBe("http://localhost:8787/ussd");
  });

  it("can be re-scored offline from the parsed JSON", () => {
    const report = buildReport(
      reportInput(brokenSuccessTrace(), (id) => [
        complaint("C1", "pin_exposed", [id("pin_exposed")]),
        complaint("C2", "no_way_back", ["E99"]),
      ], { ledgerDebits: [debit("D1")] }),
    );
    const parsed = JSON.parse(JSON.stringify(report)) as typeof report;
    const evidence = collectEvidence(
      parsed.trace,
      parsed.persona,
      parsed.ledgerDebits === null ? undefined : { debits: parsed.ledgerDebits },
    );
    expect(evidence).toEqual(parsed.evidence);
    expect(applyGuard(parsed.draft.complaints, evidence)).toEqual(parsed.verdicts);
  });
});

describe("endings", () => {
  it("writes the Mama Ngozi PIN-timeout epitaph", () => {
    const report = buildReport(
      reportInput(pinTimeoutTrace(), (id) => [complaint("C1", "session_timeout", [id("session_timeout")])]),
    );
    expect(report.ending).toEqual({
      kind: "tombstone",
      epitaph: "Here lies Mama Ngozi, who tried to send ₦5,000 but timed out at 'Enter your 4-digit PIN'.",
    });
  });

  it("uses the first haunting's kind phrase when the goal was reached", () => {
    const report = buildReport(
      reportInput(brokenSuccessTrace(), (id) => [
        complaint("C1", "pin_exposed", [id("pin_exposed")]),
        complaint("C2", "no_way_back", [id("no_way_back")]),
      ]),
    );
    expect(report.ending).toEqual({
      kind: "tombstone",
      epitaph: "Here lies Mama Ngozi, who sent ₦5,000 but had a PIN shown in the clear.",
    });
  });

  it("never shows the raw PIN in an epitaph", () => {
    const spoiled = persona("Mama Ngozi");
    const report = buildReport(
      reportInput(
        pinTimeoutTrace(),
        (id) => [complaint("C1", "session_timeout", [id("session_timeout")])],
        { persona: { ...spoiled, name: `Mama ${PIN}` } },
      ),
    );
    expect(report.ending.kind).toBe("tombstone");
    if (report.ending.kind === "tombstone") {
      expect(report.ending.epitaph).not.toContain(PIN);
      expect(report.ending.epitaph).toContain("****");
    }
  });

  it("stamps a clean goal-reached run as exorcised with the transfer line", () => {
    const report = buildReport(reportInput(fixedSuccessTrace(), []));
    expect(report.hauntings).toBe(0);
    expect(report.ending).toEqual({
      kind: "exorcised",
      stamp: "LINE EXORCISED · 0 HAUNTINGS",
      restLine: "Transfer cleared. This caller rests in peace.",
    });
  });

  it("uses the short rest line when the goal was not reached or has no amount", () => {
    const ended = trace(records([{ screenText: MAIN, replyKind: "CON" }, { input: "0", screenText: "Goodbye.", replyKind: "END" }]), "ended");
    const report = buildReport(reportInput(ended, []));
    expect(report.ending).toEqual({
      kind: "exorcised",
      stamp: "LINE EXORCISED · 0 HAUNTINGS",
      restLine: "This caller rests in peace.",
    });
  });

  it("says inconclusive when the engine stopped the visit and nothing is proven", () => {
    const stopped = trace(records([{ screenText: MAIN, replyKind: "CON" }]), "decision_failed");
    const report = buildReport(reportInput(stopped, [complaint("C1", "deep_menu", [])]));
    expect(report.whispers).toBe(1);
    expect(report.ending).toEqual({ kind: "inconclusive", line: "This run was inconclusive. No verdict." });
  });
});
