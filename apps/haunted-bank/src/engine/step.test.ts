import { detectWayBack, measureReply } from "@ghost-callers/protocol";
import { describe, expect, it } from "vitest";
import { DEFAULT_BANK_CONFIG } from "./config.js";
import { seedLedger } from "./ledger.js";
import { handleUssdStep } from "./step.js";
import type { LedgerState, StepResult } from "./types.js";

const PHONE = "+2348000000001";
const ADA = "0000000001";
const NOW = 1_000_000;

function step(
  text: string,
  ledger: LedgerState = seedLedger(DEFAULT_BANK_CONFIG),
  sessionId = "S1",
): StepResult {
  return handleUssdStep({
    mode: "fixed",
    config: DEFAULT_BANK_CONFIG,
    phoneNumber: PHONE,
    sessionId,
    text,
    nowMs: NOW,
    ledger,
  });
}

const TRANSFER = `2*${ADA}*5000*1*1234`;
const balanceOf = (l: LedgerState): number | undefined => l.callers[PHONE]?.balanceNaira;

describe("handleUssdStep (fixed mode)", () => {
  it("shows the main menu for empty text", () => {
    const r = step("");
    expect(r.reply.kind).toBe("CON");
    expect(r.reply.screenText).toBe(
      "Welcome to *919# Bank\n1. Check balance\n2. Send money\n0. Exit",
    );
    expect(r.screenId).toBe("main");
  });

  it("shows the balance with an Offers option", () => {
    const r = step("1");
    expect(r.reply.screenText).toBe("Balance: NGN 50,000\n1. Offers\n0. Back");
  });

  it("shows the offers screen with a way back", () => {
    const r = step("1*1");
    expect(r.screenId).toBe("offers");
    expect(r.reply.screenText).toContain("Offer:");
    expect(r.reply.screenText).toContain("0. Back");
  });

  it("0 goes back from balance, offers and PIN", () => {
    expect(step("1*0").screenId).toBe("main");
    expect(step("1*1*0").screenId).toBe("balance");
    expect(step(`2*${ADA}*5000*1*0`).screenId).toBe("confirm");
  });

  it("0 on main ends the session", () => {
    const r = step("0");
    expect(r.reply.kind).toBe("END");
  });

  it("re-shows the screen with a hint for an invalid option", () => {
    const r = step("9");
    expect(r.reply.kind).toBe("CON");
    expect(r.reply.screenText).toBe(
      "Invalid choice. Try again.\nWelcome to *919# Bank\n1. Check balance\n2. Send money\n0. Exit",
    );
  });

  it("completes a transfer: exact confirmation, one debit, payee in the END", () => {
    const confirm = step(`2*${ADA}*5000`);
    expect(confirm.reply.screenText).toBe(
      "Send NGN 5,000 to ADA OKAFOR?\n1. Yes\n2. No\n0. Back",
    );
    const done = step(TRANSFER);
    expect(done.reply.kind).toBe("END");
    expect(done.reply.screenText).toContain("ADA OKAFOR");
    expect(done.ledger.debits).toHaveLength(1);
    expect(balanceOf(done.ledger)).toBe(45000);
  });

  it("reports Account not found", () => {
    const r = step("2*0000000099");
    expect(r.reply.kind).toBe("CON");
    expect(r.reply.screenText.startsWith("Account not found\n")).toBe(true);
    expect(r.screenId).toBe("recipient");
  });

  it("reports Insufficient funds", () => {
    const r = step(`2*${ADA}*50001`);
    expect(r.reply.screenText.startsWith("Insufficient funds\n")).toBe(true);
    expect(r.screenId).toBe("amount");
  });

  it("reports Enter 4 digits for a bad PIN and does not debit", () => {
    const r = step(`2*${ADA}*5000*1*12`);
    expect(r.reply.screenText.startsWith("Enter 4 digits\n")).toBe(true);
    expect(r.ledger.debits).toHaveLength(0);
  });

  it("re-asks when the amount has letters", () => {
    const r = step(`2*${ADA}*abc`);
    expect(r.reply.kind).toBe("CON");
    expect(r.reply.screenText).toContain("Enter amount in numbers only");
  });

  it("shows the Last transfer line after a transfer", () => {
    const done = step(TRANSFER);
    const r = step("", done.ledger, "S2");
    expect(r.reply.screenText).toContain(
      "Last transfer: NGN 5,000 to ADA OKAFOR, successful",
    );
  });

  it("extending or truncating the completing text adds no debit", () => {
    const extended = step(`${TRANSFER}*1`);
    expect(extended.ledger.debits).toHaveLength(0);
    const truncated = step(`2*${ADA}*5000*1`);
    expect(truncated.ledger.debits).toHaveLength(0);
    expect(truncated.screenId).toBe("pin");
  });

  it("gives deep-equal results for identical inputs", () => {
    expect(step(TRANSFER)).toEqual(step(TRANSFER));
  });
});

function brokenStep(
  text: string,
  ledger: LedgerState = seedLedger(DEFAULT_BANK_CONFIG),
  sessionId = "B1",
): StepResult {
  return handleUssdStep({
    mode: "broken",
    config: DEFAULT_BANK_CONFIG,
    phoneNumber: PHONE,
    sessionId,
    text,
    nowMs: NOW,
    ledger,
  });
}

const BROKEN_PREFIX = `2*1*1*1*${ADA}*5000`;
const BROKEN_TRANSFER = `${BROKEN_PREFIX}*1234`;

describe("handleUssdStep (broken mode, planted bugs)", () => {
  it("over_length: balance is 230 to 250 septets of GSM-7, over the limit", () => {
    const m = measureReply(brokenStep("1").reply);
    expect(m.encoding).toBe("gsm7");
    expect(m.length).toBeGreaterThanOrEqual(230);
    expect(m.length).toBeLessThanOrEqual(250);
    expect(m.length).toBeGreaterThan(DEFAULT_BANK_CONFIG.gsm7Septets);
    expect(m.overLimit).toBe(true);
  });

  it("deep_menu: sending money passes through six screens in order", () => {
    const texts = [
      "2",
      "2*1",
      "2*1*1",
      "2*1*1*1",
      `2*1*1*1*${ADA}`,
      BROKEN_PREFIX,
    ];
    const ids = texts.map((t) => brokenStep(t).screenId);
    expect(ids).toEqual([
      "select_bank",
      "select_branch",
      "account_type",
      "recipient",
      "amount",
      "pin",
    ]);
    // Fixed mode reaches the PIN in 4 screens (recipient, amount, confirm, pin).
    expect(step(`2*${ADA}*5000*1`).screenId).toBe("pin");
  });

  it("no_way_back: select_bank offers no 0 or 00, and 0 is an invalid choice", () => {
    const r = brokenStep("2");
    expect(r.screenId).toBe("select_bank");
    expect(detectWayBack(r.reply.screenText).offersWayBack).toBe(false);
    const zero = brokenStep("2*0");
    expect(zero.screenId).toBe("select_bank");
    expect(zero.reply.screenText.startsWith("Invalid choice. Try again.\n")).toBe(true);
  });

  it("input_kills_session: letters on the amount END the session", () => {
    const r = brokenStep(`2*1*1*1*${ADA}*abc`);
    expect(r.reply.kind).toBe("END");
    expect(r.reply.screenText).toBe("Error. Session ended.");
  });

  it("slow_reply: the PIN step reports slowDelayMs, other steps are fast", () => {
    expect(brokenStep(BROKEN_TRANSFER).serverDelayMs).toBe(DEFAULT_BANK_CONFIG.slowDelayMs);
    expect(brokenStep(BROKEN_PREFIX).serverDelayMs).toBe(DEFAULT_BANK_CONFIG.fastDelayMs);
    expect(step(TRANSFER).serverDelayMs).toBe(DEFAULT_BANK_CONFIG.fastDelayMs);
  });

  it("unclear_confirmation: no reply before the PIN shows the payee name or a confirm screen", () => {
    const prefixes = ["", "2", "2*1", "2*1*1", "2*1*1*1", `2*1*1*1*${ADA}`, BROKEN_PREFIX];
    for (const t of prefixes) {
      const r = brokenStep(t);
      expect(r.screenId).not.toBe("confirm");
      expect(r.reply.screenText).not.toContain("ADA OKAFOR");
    }
    // The amount is entered and the very next screen is the PIN prompt.
    expect(brokenStep(BROKEN_PREFIX).reply.screenText).toContain("PIN");
    expect(brokenStep(BROKEN_PREFIX).reply.screenText).not.toContain("5,000");
  });

  it("pin_exposed: the success reply echoes the PIN", () => {
    const r = brokenStep(BROKEN_TRANSFER);
    expect(r.reply.kind).toBe("END");
    expect(r.reply.screenText).toContain("PIN 1234");
    expect(step(TRANSFER).reply.screenText).not.toContain("1234");
  });

  it("double_charge: a repeat in a new session debits twice and shows no Last transfer line", () => {
    const first = brokenStep(BROKEN_TRANSFER, undefined, "B1");
    const second = brokenStep(BROKEN_TRANSFER, first.ledger, "B2");
    expect(second.ledger.debits).toHaveLength(2);
    expect(balanceOf(second.ledger)).toBe(40000);
    expect(brokenStep("", second.ledger, "B3").reply.screenText).not.toContain("Last transfer");
  });
});
