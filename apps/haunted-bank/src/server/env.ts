// Service config loader. Reads only the env record passed in, so tests need
// no process state. Error messages name the variable, never its value.

import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import { resolveBankConfig } from "../engine/config.js";
import type { BankConfig, BankMode } from "../engine/types.js";

export interface ServiceConfig {
  /** BANK_MODE: "broken" or "fixed", default "fixed". */
  readonly defaultMode: BankMode;
  /** True when NODE_ENV is "production". The ledger route gate reads this. */
  readonly production: boolean;
  /** PORT: integer 1 to 65535, default 3919. */
  readonly port: number;
  /** SLOW_DELAY_MS maps to slowDelayMs; every other field takes its default. */
  readonly bank: BankConfig;
}

export const DEFAULT_PORT = 3919;

const invalid = (field: string, message: string): Result<never, ErrorValue<"invalid_env">> =>
  err(errorValue("invalid_env", message, { field }));

/** Absent, empty or whitespace-only counts as unset. */
const read = (env: Readonly<Record<string, string | undefined>>, name: string): string | undefined => {
  const raw = env[name];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  return trimmed === "" ? undefined : trimmed;
};

const parseInteger = (text: string): number | undefined =>
  /^\d+$/.test(text) && text.length <= 15 ? Number(text) : undefined;

export function loadServiceConfig(
  env: Readonly<Record<string, string | undefined>>,
): Result<ServiceConfig, ErrorValue<"invalid_env">> {
  let defaultMode: BankMode = "fixed";
  const modeText = read(env, "BANK_MODE");
  if (modeText !== undefined) {
    if (modeText !== "broken" && modeText !== "fixed") {
      return invalid("BANK_MODE", "BANK_MODE must be broken or fixed.");
    }
    defaultMode = modeText;
  }

  let port = DEFAULT_PORT;
  const portText = read(env, "PORT");
  if (portText !== undefined) {
    const parsed = parseInteger(portText);
    if (parsed === undefined || parsed < 1 || parsed > 65535) {
      return invalid("PORT", "PORT must be a whole number from 1 to 65535.");
    }
    port = parsed;
  }

  let slowDelayMs: number | undefined;
  const slowText = read(env, "SLOW_DELAY_MS");
  if (slowText !== undefined) {
    const parsed = parseInteger(slowText);
    if (parsed === undefined || parsed < 1) {
      return invalid("SLOW_DELAY_MS", "SLOW_DELAY_MS must be a whole number of milliseconds, 1 or more.");
    }
    slowDelayMs = parsed;
  }

  const bank = resolveBankConfig(slowDelayMs === undefined ? {} : { slowDelayMs });
  if (!bank.ok) {
    return invalid("SLOW_DELAY_MS", "SLOW_DELAY_MS must be a whole number of milliseconds, 1 or more.");
  }

  return ok({
    defaultMode,
    production: read(env, "NODE_ENV") === "production",
    port,
    bank: bank.value,
  });
}
