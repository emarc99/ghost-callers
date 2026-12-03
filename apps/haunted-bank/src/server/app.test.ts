// Production gate: the test-only ledger routes must not exist in production
// mode, whatever other options are set (security.md).
// Route behaviour tests live in routes.test.ts.

import { describe, expect, it } from "vitest";
import { DEFAULT_BANK_CONFIG } from "../engine/config.js";
import type { BankMode } from "../engine/types.js";
import { createApp } from "./app.js";

const MODES: readonly BankMode[] = ["broken", "fixed"];

const build = (production: boolean, defaultMode: BankMode) =>
  createApp({
    defaultMode,
    production,
    bank: DEFAULT_BANK_CONFIG,
    now: () => 1_000_000,
    sleep: async () => {},
  });

const QUERIES = ["", "?mode=broken", "?mode=fixed", "?mode=bogus", "?mode=", "?x=1&mode=fixed"];

const ussdBody = new URLSearchParams({
  sessionId: "S1",
  serviceCode: "*919#",
  phoneNumber: "+2348000000001",
  networkCode: "00000",
  text: "",
}).toString();

describe("production gate", () => {
  for (const defaultMode of MODES) {
    it(`returns 404 for the test routes in production (defaultMode ${defaultMode})`, async () => {
      const app = build(true, defaultMode);
      for (const query of QUERIES) {
        const get = await app.request(`/__test/ledger${query}`);
        expect(get.status, `GET ${query}`).toBe(404);
        const post = await app.request(`/__test/reset${query}`, { method: "POST" });
        expect(post.status, `POST ${query}`).toBe(404);
      }
    });

    it(`still serves /ussd in production (defaultMode ${defaultMode})`, async () => {
      const app = build(true, defaultMode);
      const res = await app.request("/ussd", {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: ussdBody,
      });
      expect(res.status).toBe(200);
      expect(await res.text()).toMatch(/^CON /);
    });

    it(`registers the test routes outside production (defaultMode ${defaultMode})`, async () => {
      const app = build(false, defaultMode);
      expect((await app.request("/__test/ledger")).status).toBe(200);
      expect((await app.request("/__test/reset", { method: "POST" })).status).toBe(200);
    });
  }
});
