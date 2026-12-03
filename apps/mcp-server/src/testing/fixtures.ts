// Offline test fixtures for the MCP server handlers. Never exported from index.ts and
// never imported by runtime source. Synthetic data only: no process.env, no network.
//
// One routed fetch sends USSD and ledger requests to the haunted bank's Hono app in
// process and LLM requests to a scripted stub. Any other URL throws.

import { loadPersonas } from "@ghost-callers/callers/personas";
import { LLM_ENV } from "@ghost-callers/callers/openai";
import { createApp, DEFAULT_BANK_CONFIG } from "@ghost-callers/haunted-bank";
import type { RunReport } from "@ghost-callers/report";
import { createReportStore, RUNS_FILE } from "../deps.js";
import type { ReportStore, ServerDeps } from "../deps.js";

export const BANK_URL = "http://bank.test/ussd";
export const LEDGER_URL = "http://bank.test/__test/ledger";
export const LLM_BASE_URL = "http://llm.test/v1";
export const LLM_MODEL = "fake-model-x";
export const LLM_KEY = "fake-llm-key";

/** Seed 2 keeps Mama Ngozi's 2G line up, so the goal is reached in both modes. */
export const SEED = 2;
export const CALLER = "mama-ngozi";
/** Synthetic MSISDN range: +2348000000001 to +2348000000099. */
export const SYNTHETIC_MSISDN = "+2348000000001";
export const SYNTHETIC_NAME = "ADA OKAFOR";

/** Fake LLM env values, so secret-leak checks can search result text for them. */
export const STUB_ENV: Readonly<Record<string, string | undefined>> = {
  [LLM_ENV.baseUrl]: LLM_BASE_URL,
  [LLM_ENV.model]: LLM_MODEL,
  [LLM_ENV.apiKey]: LLM_KEY,
};

export const bankUrl = (mode: "broken" | "fixed"): string => `${BANK_URL}?mode=${mode}`;
export const ledgerUrl = (mode: "broken" | "fixed"): string => `${LEDGER_URL}?mode=${mode}`;

/** Strings that must never appear in any tool result text. */
export const SECRET_STRINGS: readonly string[] = [
  LLM_KEY,
  LLM_BASE_URL,
  LLM_MODEL,
  "llm.test",
  "mode=broken",
  "mode=fixed",
];

/** Keyword table over the latest screen, wording from the bank's screens.ts. */
export function answerForScreen(screen: string): string {
  if (/4-digit PIN/.test(screen)) return "1234";
  if (/Welcome to/.test(screen)) return "2";
  if (/recipient account/i.test(screen)) return "0000000001";
  if (/amount in/i.test(screen)) return "5000";
  if (/Select bank|Select branch|Select account type/.test(screen)) return "1";
  if (/\?\n1\. Yes/.test(screen)) return "1";
  return "0";
}

/** A gate that holds the first LLM response open until `release()` is called. */
export interface Gate {
  /** Resolves once the first LLM request has reached the gate. */
  readonly entered: Promise<void>;
  release(): void;
}

export function createGate(): Gate & { wait(): Promise<void> } {
  let release!: () => void;
  let enter!: () => void;
  const open = new Promise<void>((resolve) => {
    release = resolve;
  });
  const entered = new Promise<void>((resolve) => {
    enter = resolve;
  });
  let used = false;
  return {
    entered,
    release,
    wait: async () => {
      if (used) return;
      used = true;
      enter();
      await open;
    },
  };
}

export interface RequestCounter {
  readonly count: () => number;
  readonly urls: () => readonly string[];
}

export interface ScenarioOptions {
  /** Default "fixed"; the `mode` query value on each request still wins. */
  readonly defaultMode?: "broken" | "fixed";
  /** Decision turns whose screen matches this get prose instead of JSON. */
  readonly proseOn?: RegExp;
  /** Non-200 status for ledger requests. */
  readonly ledgerStatus?: number;
  /** Replaces the ledger response body (sent with status 200 unless ledgerStatus is set). */
  readonly ledgerBody?: string;
  /** Holds the first LLM response open. */
  readonly gate?: Pick<ReturnType<typeof createGate>, "wait">;
}

export interface RoutedWorld {
  readonly fetch: typeof fetch;
  readonly now: () => number;
  readonly requests: RequestCounter;
}

/** Builds the routed fetch, an injected clock and a request counter. */
export function createRoutedWorld(options: ScenarioOptions = {}): RoutedWorld {
  let clock = 1_000_000;
  const now = (): number => clock;
  const app = createApp({
    defaultMode: options.defaultMode ?? "fixed",
    production: false,
    bank: DEFAULT_BANK_CONFIG,
    now,
    sleep: async (ms) => {
      clock += ms;
    },
  });

  const seen: string[] = [];

  const routed = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input);
    seen.push(url);

    if (url.startsWith(LLM_BASE_URL)) {
      if (options.gate !== undefined) await options.gate.wait();
      const body = JSON.parse(String(init?.body)) as { messages: { role: string; content: string }[] };
      const last = body.messages[body.messages.length - 1];
      const system = body.messages[0]?.content ?? "";
      let content: string;
      if (last?.content === "Write your report now.") {
        const complaints = [...system.matchAll(/^(E\d+) (\w+):/gm)].map((m) => ({
          kind: m[2],
          text: `Problem measured as ${m[2]}.`,
          cites: [m[1]],
        }));
        content = JSON.stringify({ summary: "It went badly.", complaints });
      } else {
        const screenMessage = [...body.messages].reverse().find((m) => m.content.includes("Screen:\n"));
        const screen = (screenMessage?.content ?? "").replace(/^[\s\S]*?Screen:\n/, "");
        content =
          options.proseOn?.test(screen) === true
            ? "I am not sure what to press here."
            : JSON.stringify({ thought: "I press it.", input: answerForScreen(screen) });
      }
      return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200 });
    }

    if (url.startsWith(LEDGER_URL)) {
      if (options.ledgerStatus !== undefined && options.ledgerStatus !== 200) {
        return new Response("boom", { status: options.ledgerStatus });
      }
      if (options.ledgerBody !== undefined) {
        return new Response(options.ledgerBody, { status: 200 });
      }
    }

    if (url.startsWith("http://bank.test/")) {
      return app.fetch(new Request(url, init));
    }

    throw new Error("unrouted URL in test fetch");
  };

  return {
    fetch: routed as typeof fetch,
    now,
    requests: { count: () => seen.length, urls: () => [...seen] },
  };
}

/** In-memory file writer and reader over one Map. */
export interface MemoryFiles {
  readonly files: Map<string, string>;
  readonly writeFile: (path: string, data: string) => Promise<void>;
  readonly readFile: (path: string) => Promise<string>;
}

export function createMemoryFiles(initial: Iterable<readonly [string, string]> = []): MemoryFiles {
  const files = new Map<string, string>(initial);
  return {
    files,
    writeFile: async (path, data) => {
      files.set(path, data);
    },
    readFile: async (path) => {
      const text = files.get(path);
      if (text === undefined) throw new Error("ENOENT");
      return text;
    },
  };
}

/** A writer that always rejects, for the `saved: "failed"` check. */
export const throwingWriteFile = async (): Promise<void> => {
  throw new Error("disk full");
};

export interface TestKit {
  readonly deps: ServerDeps;
  readonly files: MemoryFiles;
  readonly requests: RequestCounter;
  readonly store: ReportStore;
}

/** Full kit: deps plus handles on the file map and the request counter. */
export function makeTestKit(
  overrides: Partial<ServerDeps> = {},
  options: ScenarioOptions = {},
): TestKit {
  const world = createRoutedWorld(options);
  const files = createMemoryFiles();
  const store = overrides.store ?? createReportStore();
  const deps: ServerDeps = {
    env: STUB_ENV,
    fetch: world.fetch,
    now: world.now,
    loadPersonas,
    writeFile: files.writeFile,
    readFile: files.readFile,
    ...overrides,
    store,
  };
  return { deps, files, requests: world.requests, store };
}

/** Builds a ServerDeps with a fresh store; overrides win over every default. */
export function makeDeps(
  overrides: Partial<ServerDeps> = {},
  options: ScenarioOptions = {},
): ServerDeps {
  return makeTestKit(overrides, options).deps;
}

/**
 * A minimal report for get_report tests. Only `schemaVersion` matters to get_report, so the
 * rest is a small synthetic stand-in, not a full pipeline result.
 */
export function sampleReport(): RunReport {
  return {
    schemaVersion: 1,
    persona: { id: CALLER, name: SYNTHETIC_NAME, phoneNumber: SYNTHETIC_MSISDN },
    target: { serviceCode: "*919#", url: BANK_URL, mode: null },
    hauntings: 0,
    whispers: 0,
    goalReached: true,
    outcome: "goal_reached",
    verdicts: [],
    evidence: [],
  } as unknown as RunReport;
}

/** Runs_File text for the given schemaVersion, two-space JSON with a trailing newline. */
export function sampleRunsFileText(schemaVersion: number = 1): string {
  return JSON.stringify({ ...sampleReport(), schemaVersion }, null, 2) + "\n";
}

export { RUNS_FILE };
