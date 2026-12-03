import { loadPersonas } from "@ghost-callers/callers/personas";
import { describe, expect, it } from "vitest";
import { USAGE, USAGE_ERROR_MESSAGE, overlayEnv, parseArgs } from "./args.js";
import { runCli } from "./cli.js";
import type { CliDeps } from "./cli.js";

const URL_OK = "http://localhost:8787/ussd";

describe("parseArgs", () => {
  it("applies defaults", () => {
    expect(parseArgs(["haunt", URL_OK, "--caller", "musa"])).toEqual({
      kind: "haunt",
      args: {
        url: URL_OK,
        caller: "musa",
        seed: 1,
        serviceCode: "*919#",
        ledgerUrl: null,
        failOnHaunting: false,
        out: null,
      },
    });
  });

  it("reads every option", () => {
    const parsed = parseArgs([
      "haunt", URL_OK, "--caller", "chidi", "--seed", "7", "--service-code", "*737#",
      "--ledger-url", "https://localhost:9/ledger", "--fail-on-haunting", "--out", "r.json",
    ]);
    expect(parsed).toEqual({
      kind: "haunt",
      args: {
        url: URL_OK,
        caller: "chidi",
        seed: 7,
        serviceCode: "*737#",
        ledgerUrl: "https://localhost:9/ledger",
        failOnHaunting: true,
        out: "r.json",
      },
    });
  });

  const usageErrors: Record<string, string[]> = {
    "no arguments": [],
    "unknown subcommand": ["scare", URL_OK, "--caller", "musa"],
    "missing url": ["haunt", "--caller", "musa"],
    "extra positional": ["haunt", URL_OK, "extra", "--caller", "musa"],
    "missing caller": ["haunt", URL_OK],
    "option without value": ["haunt", URL_OK, "--caller"],
    "option followed by option": ["haunt", URL_OK, "--caller", "--seed", "1"],
    "unknown option": ["haunt", URL_OK, "--caller", "musa", "--bogus"],
    "non-http ledger url": ["haunt", URL_OK, "--caller", "musa", "--ledger-url", "ftp://x/y"],
    "unparseable ledger url": ["haunt", URL_OK, "--caller", "musa", "--ledger-url", "nope"],
  };
  for (const [name, argv] of Object.entries(usageErrors)) {
    it(`rejects ${name} with the fixed message`, () => {
      expect(parseArgs(argv)).toEqual({ kind: "usage_error", message: USAGE_ERROR_MESSAGE });
    });
  }

  describe("seed bounds", () => {
    const withSeed = (seed: string) => parseArgs(["haunt", URL_OK, "--caller", "musa", "--seed", seed]);
    it.each([
      ["0", 0],
      ["4294967295", 4294967295],
    ])("accepts %s", (text, n) => {
      const parsed = withSeed(text);
      expect(parsed.kind === "haunt" && parsed.args.seed).toBe(n);
    });
    it.each(["-1", "4294967296", "1.5", "0x1"])("rejects %s", (text) => {
      expect(withSeed(text).kind).toBe("usage_error");
    });
  });

  it("returns help for --help and -h", () => {
    expect(parseArgs(["--help"])).toEqual({ kind: "help" });
    expect(parseArgs(["haunt", "-h"])).toEqual({ kind: "help" });
  });
});

describe("overlayEnv", () => {
  it("keeps the process value when both set a name, even an empty one", () => {
    const merged = overlayEnv({ A: "process", B: "" }, { A: "file", B: "file", C: "file" });
    expect(merged).toEqual({ A: "process", B: "", C: "file" });
  });

  it("does not mutate its inputs", () => {
    const processEnv = { A: "1" };
    overlayEnv(processEnv, { B: "2" });
    expect(processEnv).toEqual({ A: "1" });
  });
});

const LLM_ENV = {
  GHOST_LLM_BASE_URL: "http://localhost:11434/v1",
  GHOST_LLM_MODEL: "fake-model",
  GHOST_LLM_API_KEY: "fake-llm-key",
};

function harness(argv: string[], env: Record<string, string | undefined> = LLM_ENV) {
  const out: string[] = [];
  const err: string[] = [];
  let fetchCalls = 0;
  const deps: CliDeps = {
    argv,
    env,
    fetch: (async () => {
      fetchCalls++;
      throw new Error("fetch must not be called");
    }) as typeof fetch,
    now: () => 0,
    loadPersonas: () => loadPersonas(),
    writeFile: async () => {},
    stdout: (line) => out.push(line),
    stderr: (line) => err.push(line),
  };
  return { deps, out, err, fetchCalls: () => fetchCalls };
}

describe("runCli front-half checks", () => {
  it("exits 2 on every usage error with zero fetch calls", async () => {
    for (const argv of [[], ["haunt"], ["haunt", URL_OK], ["haunt", URL_OK, "--caller", "musa", "--seed", "-1"]]) {
      const h = harness(argv);
      expect(await runCli(h.deps)).toBe(2);
      expect(h.fetchCalls()).toBe(0);
      expect(h.err).toContain(USAGE_ERROR_MESSAGE);
    }
  });

  // GHOST_LLM_API_KEY is optional on purpose: a local Ollama endpoint needs no key.
  it.each(["GHOST_LLM_BASE_URL", "GHOST_LLM_MODEL"])(
    "exits 2 naming %s when it is missing, with zero fetch calls",
    async (name) => {
      const env = { ...LLM_ENV, [name]: undefined };
      const h = harness(["haunt", URL_OK, "--caller", "musa"], env);
      expect(await runCli(h.deps)).toBe(2);
      expect(h.fetchCalls()).toBe(0);
      expect(h.err.join("\n")).toContain(name);
      expect(h.err.join("\n")).not.toContain("fake-llm-key");
    },
  );

  it("exits 2 for an unknown caller and names the available ones", async () => {
    const h = harness(["haunt", URL_OK, "--caller", "nobody"]);
    expect(await runCli(h.deps)).toBe(2);
    expect(h.fetchCalls()).toBe(0);
    const text = h.err.join("\n");
    for (const id of ["chidi", "mama-ngozi", "musa"]) expect(text).toContain(id);
  });

  it("exits 2 for a non-http callback URL", async () => {
    for (const url of ["ftp://localhost/ussd", "not a url"]) {
      const h = harness(["haunt", url, "--caller", "musa"]);
      expect(await runCli(h.deps)).toBe(2);
      expect(h.fetchCalls()).toBe(0);
    }
  });

  it("exits 0 with the usage on stdout for --help", async () => {
    const h = harness(["--help"], {});
    expect(await runCli(h.deps)).toBe(0);
    expect(h.out).toEqual([USAGE]);
    expect(h.fetchCalls()).toBe(0);
  });
});
