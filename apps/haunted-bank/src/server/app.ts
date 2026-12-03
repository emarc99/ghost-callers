// Hono shell around the pure engine. Holds one ledger store per mode, waits
// the engine's reported delay with an injectable sleep, and registers the
// test-only ledger routes only outside production. No request logging.

import { Hono } from "hono";
import { decodeRequest, formatReply } from "@ghost-callers/protocol";
import { isSyntheticMsisdn, seedLedger } from "../engine/ledger.js";
import { handleUssdStep } from "../engine/step.js";
import type { BankConfig, BankMode } from "../engine/types.js";
import { createMemoryLedgerStore } from "./ledger-store.js";
import type { LedgerStore } from "./ledger-store.js";

export interface AppOptions {
  readonly defaultMode: BankMode;
  readonly production: boolean;
  readonly bank: BankConfig;
  /** Current time in ms. Default Date.now. */
  readonly now?: () => number;
  /** Waits for the given milliseconds. Default setTimeout-based. */
  readonly sleep?: (ms: number) => Promise<void>;
  /** One store per mode. Default: two fresh in-memory stores. */
  readonly stores?: Readonly<Record<BankMode, LedgerStore>>;
}

const MODES: readonly BankMode[] = ["broken", "fixed"];

const isMode = (value: string | undefined): value is BankMode =>
  value === "broken" || value === "fixed";

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

export function createApp(options: AppOptions): Hono {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const stores: Readonly<Record<BankMode, LedgerStore>> =
    options.stores ?? {
      broken: createMemoryLedgerStore(seedLedger(options.bank)),
      fixed: createMemoryLedgerStore(seedLedger(options.bank)),
    };

  const app = new Hono();

  app.post("/ussd", async (c) => {
    const modeParam = c.req.query("mode");
    let mode: BankMode = options.defaultMode;
    if (modeParam !== undefined) {
      if (!isMode(modeParam)) {
        return c.text("END Invalid mode. Use broken or fixed.", 200);
      }
      mode = modeParam;
    }

    const body = await c.req.text();
    const decoded = decodeRequest(body);
    if (!decoded.ok || !isSyntheticMsisdn(decoded.value.phoneNumber)) {
      return c.text("END Invalid request.", 200);
    }
    const request = decoded.value;

    // snapshot, step and apply run with no await between them, so no other
    // request can interleave with the ledger update.
    const store = stores[mode];
    const step = handleUssdStep({
      mode,
      config: options.bank,
      phoneNumber: request.phoneNumber,
      sessionId: request.sessionId,
      text: request.text,
      nowMs: now(),
      ledger: store.snapshot(),
    });
    store.apply(step.ledger);

    if (step.serverDelayMs > 0) {
      await sleep(step.serverDelayMs);
    }
    return c.text(formatReply(step.reply), 200);
  });

  if (!options.production) {
    app.get("/__test/ledger", (c) => {
      const modeParam = c.req.query("mode");
      if (modeParam === undefined) {
        return c.json({ broken: stores.broken.snapshot(), fixed: stores.fixed.snapshot() });
      }
      if (!isMode(modeParam)) {
        return c.json({ error: "The mode parameter must be broken or fixed." }, 400);
      }
      return c.json(stores[modeParam].snapshot());
    });

    app.post("/__test/reset", (c) => {
      for (const mode of MODES) stores[mode].reset();
      return c.json({ reset: true }, 200);
    });
  }

  return app;
}
