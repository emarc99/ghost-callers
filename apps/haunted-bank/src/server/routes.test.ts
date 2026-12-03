// Route behaviour of the Hono shell, offline: app.request, injected now and sleep.

import { describe, expect, it } from "vitest";
import { DEFAULT_BANK_CONFIG } from "../engine/config.js";
import { seedLedger } from "../engine/ledger.js";
import type { BankMode, LedgerState } from "../engine/types.js";
import { createApp } from "./app.js";
import { createMemoryLedgerStore } from "./ledger-store.js";
import type { LedgerStore } from "./ledger-store.js";

const PHONE = "+2348000000001";
const FIXED_TRANSFER = "2*0000000001*5000*1*1234";
const BROKEN_TRANSFER = "2*1*1*1*0000000001*5000*1234";

function setup(defaultMode: BankMode = "fixed") {
  const stores: Record<BankMode, LedgerStore> = {
    broken: createMemoryLedgerStore(seedLedger(DEFAULT_BANK_CONFIG)),
    fixed: createMemoryLedgerStore(seedLedger(DEFAULT_BANK_CONFIG)),
  };
  const sleeps: number[] = [];
  const app = createApp({
    defaultMode,
    production: false,
    bank: DEFAULT_BANK_CONFIG,
    now: () => 1_000_000,
    sleep: async (ms) => {
      sleeps.push(ms);
    },
    stores,
  });
  return { app, stores, sleeps };
}

const form = (fields: Record<string, string>): string => new URLSearchParams(fields).toString();

const fields = (text: string, phoneNumber = PHONE, sessionId = "S1"): Record<string, string> => ({
  sessionId,
  serviceCode: "*919#",
  phoneNumber,
  networkCode: "00000",
  text,
});

const post = (app: ReturnType<typeof setup>["app"], body: string, query = "") =>
  app.request(`/ussd${query}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });

const debitCount = (store: LedgerStore): number => store.snapshot().debits.length;

describe("POST /ussd", () => {
  it("returns text/plain CON with status 200", async () => {
    const { app } = setup();
    const res = await post(app, form(fields("")));
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/plain");
    expect(await res.text()).toMatch(/^CON /);
  });

  it("returns END after a completed transfer", async () => {
    const { app } = setup();
    const res = await post(app, form(fields(FIXED_TRANSFER)));
    expect(res.status).toBe(200);
    expect(await res.text()).toMatch(/^END /);
  });

  it("uses defaultMode without ?mode=", async () => {
    const { app, stores } = setup("broken");
    await post(app, form(fields(BROKEN_TRANSFER)));
    expect(debitCount(stores.broken)).toBe(1);
    expect(debitCount(stores.fixed)).toBe(0);
  });

  it("?mode= overrides defaultMode", async () => {
    const { app, stores } = setup("broken");
    await post(app, form(fields(FIXED_TRANSFER)), "?mode=fixed");
    expect(debitCount(stores.fixed)).toBe(1);
    expect(debitCount(stores.broken)).toBe(0);
  });

  it("a broken debit leaves the fixed store unchanged, and the reverse", async () => {
    const { app, stores } = setup();
    const fixedBefore = stores.fixed.snapshot();
    await post(app, form(fields(BROKEN_TRANSFER)), "?mode=broken");
    expect(stores.fixed.snapshot()).toBe(fixedBefore);
    expect(debitCount(stores.broken)).toBe(1);

    const brokenAfter = stores.broken.snapshot();
    await post(app, form(fields(FIXED_TRANSFER)), "?mode=fixed");
    expect(stores.broken.snapshot()).toBe(brokenAfter);
    expect(debitCount(stores.fixed)).toBe(1);
  });

  it("an invalid mode returns END and touches neither store", async () => {
    const { app, stores } = setup();
    const before = [stores.broken.snapshot(), stores.fixed.snapshot()];
    for (const query of ["?mode=bogus", "?mode=", "?mode=BROKEN"]) {
      const res = await post(app, form(fields(FIXED_TRANSFER)), query);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("END Invalid mode. Use broken or fixed.");
    }
    expect([stores.broken.snapshot(), stores.fixed.snapshot()]).toEqual(before);
    expect(stores.broken.snapshot()).toBe(before[0]);
    expect(stores.fixed.snapshot()).toBe(before[1]);
  });

  it("a missing field returns END Invalid request.", async () => {
    const { app, stores } = setup();
    const { text: _text, ...rest } = fields("");
    for (const body of [form(rest), "", "not a form"]) {
      const res = await post(app, body);
      expect(res.status).toBe(200);
      expect(await res.text()).toBe("END Invalid request.");
    }
    expect(debitCount(stores.fixed)).toBe(0);
  });

  it("a non-synthetic MSISDN returns END Invalid request. and never echoes the number", async () => {
    const { app, stores } = setup();
    const real = "+2348012345678";
    for (const phone of [real, "+2348000000000", "+2348000000100", "08000000001"]) {
      const res = await post(app, form(fields(FIXED_TRANSFER, phone)));
      const text = await res.text();
      expect(res.status).toBe(200);
      expect(text).toBe("END Invalid request.");
      expect(text).not.toContain(phone);
    }
    expect(debitCount(stores.fixed)).toBe(0);
  });

  it("waits the engine's delay: broken PIN step sleeps 11000 ms", async () => {
    const { app, sleeps } = setup();
    await post(app, form(fields(BROKEN_TRANSFER)), "?mode=broken");
    expect(sleeps).toEqual([DEFAULT_BANK_CONFIG.slowDelayMs]);
    expect(DEFAULT_BANK_CONFIG.slowDelayMs).toBe(11000);
  });

  it("does not sleep on fixed-mode replies", async () => {
    const { app, sleeps } = setup();
    await post(app, form(fields(FIXED_TRANSFER)));
    await post(app, form(fields("")));
    expect(sleeps.every((ms) => ms <= 1000)).toBe(true);
  });

  it("debits persist across sessions", async () => {
    const { app, stores } = setup();
    await post(app, form(fields(FIXED_TRANSFER, PHONE, "S1")));
    const main = await (await post(app, form(fields("", PHONE, "S2")))).text();
    expect(main).toContain("Last transfer");
    expect(debitCount(stores.fixed)).toBe(1);
    expect(stores.fixed.snapshot().callers[PHONE]?.balanceNaira).toBe(
      DEFAULT_BANK_CONFIG.startingBalanceNaira - 5000,
    );
  });

  it("a repeat in a new session is deduplicated in fixed and charged twice in broken", async () => {
    const { app, stores } = setup();
    await post(app, form(fields(FIXED_TRANSFER, PHONE, "S1")));
    await post(app, form(fields(FIXED_TRANSFER, PHONE, "S2")));
    expect(debitCount(stores.fixed)).toBe(1);

    await post(app, form(fields(BROKEN_TRANSFER, PHONE, "S1")), "?mode=broken");
    await post(app, form(fields(BROKEN_TRANSFER, PHONE, "S2")), "?mode=broken");
    expect(debitCount(stores.broken)).toBe(2);
  });
});

describe("GET /__test/ledger", () => {
  it("without mode returns both ledgers", async () => {
    const { app } = setup();
    await post(app, form(fields(FIXED_TRANSFER)));
    const res = await app.request("/__test/ledger");
    expect(res.status).toBe(200);
    const body = (await res.json()) as { broken: LedgerState; fixed: LedgerState };
    expect(body.fixed.debits).toHaveLength(1);
    expect(body.broken.debits).toHaveLength(0);
    expect(body.fixed.debits[0]).toMatchObject({
      phoneNumber: PHONE,
      recipientAccount: "0000000001",
      amountNaira: 5000,
    });
  });

  it("with a valid mode returns that ledger only", async () => {
    const { app } = setup();
    await post(app, form(fields(BROKEN_TRANSFER)), "?mode=broken");
    const res = await app.request("/__test/ledger?mode=broken");
    expect(res.status).toBe(200);
    const body = (await res.json()) as LedgerState;
    expect(body.debits).toHaveLength(1);
    expect(Object.keys(body)).toEqual(expect.arrayContaining(["callers", "payees", "debits"]));
    const fixed = (await (await app.request("/__test/ledger?mode=fixed")).json()) as LedgerState;
    expect(fixed.debits).toHaveLength(0);
  });

  it("with an invalid mode returns 400 naming mode", async () => {
    const { app } = setup();
    const res = await app.request("/__test/ledger?mode=bogus");
    expect(res.status).toBe(400);
    const text = await res.text();
    expect(text).toContain("mode");
    expect(text).not.toContain("bogus");
  });

  it("holds only synthetic phone numbers", async () => {
    const { app } = setup();
    const text = await (await app.request("/__test/ledger")).text();
    const numbers = text.match(/\+\d{10,15}/g) ?? [];
    expect(numbers.length).toBeGreaterThan(0);
    for (const n of numbers) expect(n).toMatch(/^\+23480000000(0[1-9]|[1-9][0-9])$/);
  });
});

describe("POST /__test/reset", () => {
  it("resets both stores", async () => {
    const { app, stores } = setup();
    await post(app, form(fields(FIXED_TRANSFER)));
    await post(app, form(fields(BROKEN_TRANSFER)), "?mode=broken");
    expect(debitCount(stores.fixed)).toBe(1);
    expect(debitCount(stores.broken)).toBe(1);

    const res = await app.request("/__test/reset", { method: "POST" });
    expect(res.status).toBe(200);
    expect(debitCount(stores.fixed)).toBe(0);
    expect(debitCount(stores.broken)).toBe(0);
    expect(stores.fixed.snapshot().callers[PHONE]?.balanceNaira).toBe(
      DEFAULT_BANK_CONFIG.startingBalanceNaira,
    );
  });
});
