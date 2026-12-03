import { describe, expect, it } from "vitest";
import { DEFAULT_BANK_CONFIG } from "./config.js";
import { addDebit, findDuplicate, isSyntheticMsisdn, seedLedger } from "./ledger.js";

describe("isSyntheticMsisdn", () => {
  it("accepts the range boundaries", () => {
    expect(isSyntheticMsisdn("+2348000000001")).toBe(true);
    expect(isSyntheticMsisdn("+2348000000099")).toBe(true);
  });

  it("rejects values just outside the range", () => {
    expect(isSyntheticMsisdn("+2348000000000")).toBe(false);
    expect(isSyntheticMsisdn("+2348000000100")).toBe(false);
  });

  it("rejects malformed values", () => {
    expect(isSyntheticMsisdn("2348000000001")).toBe(false);
    expect(isSyntheticMsisdn("+2348000000001 ")).toBe(false);
    expect(isSyntheticMsisdn("")).toBe(false);
  });
});

describe("seedLedger", () => {
  const ledger = seedLedger(DEFAULT_BANK_CONFIG);

  it("seeds 99 callers, all with synthetic phones and 10-digit account numbers", () => {
    const phones = Object.keys(ledger.callers);
    expect(phones).toHaveLength(99);
    for (const phone of phones) {
      expect(isSyntheticMsisdn(phone)).toBe(true);
      expect(ledger.callers[phone]?.accountNumber).toMatch(/^\d{10}$/);
      expect(ledger.callers[phone]?.balanceNaira).toBe(50000);
    }
  });

  it("seeds three payees with 10-digit account numbers and no debits", () => {
    expect(ledger.payees.map((p) => p.name)).toEqual(["ADA OKAFOR", "TUNDE BALOGUN", "HAUWA SANI"]);
    for (const p of ledger.payees) expect(p.accountNumber).toMatch(/^\d{10}$/);
    expect(ledger.debits).toEqual([]);
  });
});

describe("addDebit and findDuplicate", () => {
  const phone = "+2348000000001";
  const base = seedLedger(DEFAULT_BANK_CONFIG);
  const debit = { sessionId: "S1", phoneNumber: phone, recipientAccount: "0000000001", amountNaira: 5000, atMs: 1000 };

  it("subtracts the balance without mutating the input", () => {
    const next = addDebit(base, debit);
    expect(next.callers[phone]?.balanceNaira).toBe(45000);
    expect(next.debits[0]?.id).toBe("D1");
    expect(base.callers[phone]?.balanceNaira).toBe(50000);
    expect(base.debits).toHaveLength(0);
  });

  it("finds a duplicate inside the window only", () => {
    const next = addDebit(base, debit);
    expect(findDuplicate(next, phone, "0000000001", 5000, 1000 + 599999, 600000)?.id).toBe("D1");
    expect(findDuplicate(next, phone, "0000000001", 5000, 1000 + 600000, 600000)).toBeUndefined();
    expect(findDuplicate(next, phone, "0000000001", 4000, 2000, 600000)).toBeUndefined();
  });
});
