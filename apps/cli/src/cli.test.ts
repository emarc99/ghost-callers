// End to end: the real CLI pipeline against the real haunted bank, in process.
// No socket, no real LLM: one injected fetch routes by URL prefix.

import { createApp, DEFAULT_BANK_CONFIG } from "@ghost-callers/haunted-bank";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { describe, expect, it } from "vitest";
import { runCli } from "./cli.js";
import type { CliDeps } from "./cli.js";

const BANK = "http://bank.test/ussd";
const LEDGER = "http://bank.test/__test/ledger";
const LLM_BASE = "http://llm.test/v1";
const LLM_MODEL = "fake-model-x";
const LLM_KEY = "fake-llm-key";
// The default seed (1) makes Mama Ngozi's 2G line drop on the first dial in both modes,
// so the visit ends "dropped". Seed 2 keeps the line up and reaches the goal in both modes.
const SEED = 2;

/** Keyword table over the latest screen, wording from the bank's screens.ts. */
function answerForScreen(screen: string): string {
  if (/4-digit PIN/.test(screen)) return "1234";
  if (/Welcome to/.test(screen)) return "2";
  if (/recipient account/i.test(screen)) return "0000000001";
  if (/amount in/i.test(screen)) return "5000";
  if (/Select bank|Select branch|Select account type/.test(screen)) return "1";
  if (/\?\n1\. Yes/.test(screen)) return "1";
  return "0";
}

interface Options {
  readonly mode: "broken" | "fixed";
  /** Decision turns whose screen matches this get prose instead of JSON. */
  readonly proseOn?: RegExp;
  readonly ledgerStatus?: number;
}

async function runScenario(extraArgs: string[], options: Options) {
  let clock = 1_000_000;
  const app = createApp({
    defaultMode: "fixed",
    production: false,
    bank: DEFAULT_BANK_CONFIG,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });

  const reportReplies: string[] = [];
  const fakeFetch = async (input: unknown, init?: RequestInit): Promise<Response> => {
    const url = typeof input === "string" ? input : String(input);
    if (url.startsWith(LLM_BASE)) {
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
        reportReplies.push(content);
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
    if (url.startsWith(LEDGER) && options.ledgerStatus !== undefined && options.ledgerStatus !== 200) {
      return new Response("boom", { status: options.ledgerStatus });
    }
    return app.fetch(new Request(url, init));
  };

  const out: string[] = [];
  const err: string[] = [];
  const files = new Map<string, string>();
  const deps: CliDeps = {
    argv: [
      "haunt",
      `${BANK}?mode=${options.mode}`,
      "--caller",
      "mama-ngozi",
      "--seed",
      String(SEED),
      ...extraArgs,
    ],
    env: { GHOST_LLM_BASE_URL: LLM_BASE, GHOST_LLM_MODEL: LLM_MODEL, GHOST_LLM_API_KEY: LLM_KEY },
    fetch: fakeFetch as typeof fetch,
    now: () => clock,
    loadPersonas,
    writeFile: async (path, data) => {
      files.set(path, data);
    },
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  };
  const code = await runCli(deps);
  return { code, out: out.join("\n"), err: err.join("\n"), files };
}

const ledgerArg = (mode: string) => ["--ledger-url", `${LEDGER}?mode=${mode}`];

describe("haunt end to end", () => {
  it("broken mode with --fail-on-haunting exits 3 and writes a clean report", async () => {
    const r = await runScenario(
      [...ledgerArg("broken"), "--fail-on-haunting", "--out", "report.json"],
      { mode: "broken" },
    );
    expect(r.code).toBe(3);
    expect(r.out).toContain("HAUNTING [");

    const text = r.files.get("report.json");
    expect(text).toBeDefined();
    expect(text?.endsWith("}\n")).toBe(true);
    const report = JSON.parse(text ?? "") as { target: { url: string }; hauntings: number };
    expect(text).toBe(JSON.stringify(report, null, 2) + "\n");
    expect(report.target.url).toBe(BANK);
    expect(report.hauntings).toBeGreaterThan(0);

    const everything = `${r.out}\n${r.err}`;
    for (const secret of [LLM_KEY, LLM_BASE, LLM_MODEL, BANK, LEDGER, "llm.test", "bank.test"]) {
      expect(everything).not.toContain(secret);
    }
    expect(text).not.toContain(LLM_KEY);
    expect(text).not.toContain("mode=");
  });

  it("broken mode without --fail-on-haunting exits 0", async () => {
    const r = await runScenario(ledgerArg("broken"), { mode: "broken" });
    expect(r.code).toBe(0);
    expect(r.out).toContain("HAUNTING [");
  });

  it("fixed mode exits 0 and prints the exorcised stamp", async () => {
    const r = await runScenario([...ledgerArg("fixed"), "--fail-on-haunting"], { mode: "fixed" });
    expect(r.out).toContain("Outcome: goal_reached");
    expect(r.out).toContain("LINE EXORCISED · 0 HAUNTINGS");
    expect(r.code).toBe(0);
  });

  it("a ledger request answering 500 exits 1", async () => {
    const r = await runScenario(ledgerArg("broken"), { mode: "broken", ledgerStatus: 500 });
    expect(r.code).toBe(1);
    expect(r.err).not.toContain(LEDGER);
  });

  it("decision_failed prints the summary, writes --out and exits 1 despite hauntings", async () => {
    const r = await runScenario(
      [...ledgerArg("broken"), "--fail-on-haunting", "--out", "report.json"],
      { mode: "broken", proseOn: /Select bank/ },
    );
    expect(r.out).toContain("Outcome: decision_failed");
    expect(r.out).toContain("HAUNTING [");
    expect(r.files.has("report.json")).toBe(true);
    expect(r.code).toBe(1);
  });
});
