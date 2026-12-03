/**
 * Command-line parsing for `ghost-callers haunt`. Pure: no process access, no I/O.
 * Persona ids and the Phone_Config are checked later by `runCli`.
 */

export const DEFAULT_SEED = 1;
export const DEFAULT_SERVICE_CODE = "*919#";
export const MAX_SEED = 4294967295;

export const USAGE =
  "Usage: ghost-callers haunt <url> --caller <id> [--seed <n>] [--service-code <code>] [--ledger-url <url>] [--fail-on-haunting] [--out <file.json>]";

/** The one message a usage error carries. It never echoes an argument. */
export const USAGE_ERROR_MESSAGE = "Invalid command line.";

export interface HauntArgs {
  readonly url: string;
  readonly caller: string;
  readonly seed: number;
  readonly serviceCode: string;
  readonly ledgerUrl: string | null;
  readonly failOnHaunting: boolean;
  readonly out: string | null;
}

export type ParsedArgs =
  | { readonly kind: "haunt"; readonly args: HauntArgs }
  | { readonly kind: "help" }
  | { readonly kind: "usage_error"; readonly message: string };

const USAGE_ERROR: ParsedArgs = { kind: "usage_error", message: USAGE_ERROR_MESSAGE };

const VALUE_OPTIONS = new Set(["--caller", "--seed", "--service-code", "--ledger-url", "--out"]);

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function parseSeed(value: string): number | null {
  if (!/^[0-9]+$/.test(value)) return null;
  const n = Number(value);
  return Number.isSafeInteger(n) && n <= MAX_SEED ? n : null;
}

/** Parses the argument list (without `node` and the script path). */
export function parseArgs(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = [];
  const values = new Map<string, string>();
  let failOnHaunting = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === undefined) return USAGE_ERROR;
    if (arg === "--help" || arg === "-h") return { kind: "help" };
    if (arg === "--fail-on-haunting") {
      failOnHaunting = true;
    } else if (VALUE_OPTIONS.has(arg)) {
      const value = argv[i + 1];
      if (value === undefined || value === "" || value.startsWith("--")) return USAGE_ERROR;
      values.set(arg, value);
      i++;
    } else if (arg.startsWith("-") && arg !== "-") {
      return USAGE_ERROR;
    } else {
      positionals.push(arg);
    }
  }

  const [subcommand, url, ...extra] = positionals;
  if (subcommand !== "haunt" || url === undefined || extra.length > 0) return USAGE_ERROR;

  const caller = values.get("--caller");
  if (caller === undefined) return USAGE_ERROR;

  const seedText = values.get("--seed");
  const seed = seedText === undefined ? DEFAULT_SEED : parseSeed(seedText);
  if (seed === null) return USAGE_ERROR;

  const ledgerUrl = values.get("--ledger-url") ?? null;
  if (ledgerUrl !== null && !isHttpUrl(ledgerUrl)) return USAGE_ERROR;

  return {
    kind: "haunt",
    args: {
      url,
      caller,
      seed,
      serviceCode: values.get("--service-code") ?? DEFAULT_SERVICE_CODE,
      ledgerUrl,
      failOnHaunting,
      out: values.get("--out") ?? null,
    },
  };
}

/**
 * Returns a copy of `processEnv` with `fileVars` added for every name the process
 * environment doesn't set. A process value, even an empty one, always wins.
 */
export function overlayEnv(
  processEnv: Readonly<Record<string, string | undefined>>,
  fileVars: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = { ...processEnv };
  for (const [name, value] of Object.entries(fileVars)) {
    if (value !== undefined && merged[name] === undefined) merged[name] = value;
  }
  return merged;
}
