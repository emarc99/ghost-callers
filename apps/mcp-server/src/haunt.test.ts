import { describe, expect, it } from "vitest";
import { LLM_ENV } from "@ghost-callers/callers/openai";
import { createReportStore, RUNS_FILE } from "./deps.js";
import { getReport, haunt } from "./handlers.js";
import type { HauntInput } from "./handlers.js";
import {
  bankUrl,
  CALLER,
  createGate,
  ledgerUrl,
  makeTestKit,
  SECRET_STRINGS,
  SEED,
  STUB_ENV,
  throwingWriteFile,
} from "./testing/fixtures.js";

type Mode = "broken" | "fixed";

const input = (mode: Mode, extra: Partial<HauntInput> = {}): HauntInput => ({
  caller: CALLER,
  url: bankUrl(mode),
  ledgerUrl: ledgerUrl(mode),
  seed: SEED,
  ...extra,
});

const textOf = (result: { content: readonly { type: string; text?: string }[] }): string =>
  result.content.map((c) => c.text ?? "").join("\n");

const expectNoSecrets = (text: string): void => {
  for (const secret of SECRET_STRINGS) expect(text).not.toContain(secret);
};

describe("haunt: end-to-end summary", () => {
  it("broken mode: reports hauntings with receipts, a tombstone, and matches the cached report", async () => {
    const kit = makeTestKit({}, { defaultMode: "broken" });
    const result = await haunt(input("broken"), kit.deps);
    expect(result.isError).toBe(false);
    const text = textOf(result);
    const summary = JSON.parse(text);
    const cached = kit.store.latest;
    expect(cached).not.toBeNull();
    if (cached === null) return;

    expect(summary.hauntingDetails.length).toBeGreaterThanOrEqual(1);
    for (const h of summary.hauntingDetails) expect(h.receipt.length).toBeGreaterThan(0);
    expect(summary.ending.kind).toBe("tombstone");
    expect(summary.ledgerMeasured).toBe(true);
    expect(summary.hauntings).toBe(cached.hauntings);
    expect(summary.whispers).toBe(cached.whispers);
    expect(summary.ending).toEqual(cached.ending);
    expect(summary.hauntingDetails).toHaveLength(cached.hauntings);
    expect(summary.whisperDetails).toHaveLength(cached.whispers);
    expectNoSecrets(text);
  });

  it("fixed mode: 0 hauntings and an exorcised ending", async () => {
    const kit = makeTestKit({}, { defaultMode: "fixed" });
    const result = await haunt(input("fixed"), kit.deps);
    expect(result.isError).toBe(false);
    const summary = JSON.parse(textOf(result));
    expect(summary.hauntings).toBe(0);
    expect(summary.hauntingDetails).toEqual([]);
    expect(summary.ending.kind).toBe("exorcised");
    expectNoSecrets(textOf(result));
  });
});

describe("haunt: input checks send no requests", () => {
  const rows: {
    name: string;
    input: Partial<HauntInput>;
    env?: Record<string, string | undefined>;
    code: string;
    field?: string;
    contains?: string[];
  }[] = [
    { name: "seed -1", input: { seed: -1 }, code: "invalid_input", field: "seed" },
    { name: "seed 1.5", input: { seed: 1.5 }, code: "invalid_input", field: "seed" },
    {
      name: "ftp ledgerUrl",
      input: { ledgerUrl: "ftp://bank.test/__test/ledger" },
      code: "invalid_input",
      field: "ledgerUrl",
    },
    {
      name: "missing LLM model",
      input: {},
      env: { ...STUB_ENV, [LLM_ENV.model]: undefined },
      code: "missing_llm_env",
      field: LLM_ENV.model,
    },
    {
      name: "unknown caller",
      input: { caller: "nobody" },
      code: "unknown_caller",
      contains: ["chidi", "mama-ngozi", "musa"],
    },
  ];

  for (const row of rows) {
    it(row.name, async () => {
      const kit = makeTestKit(row.env !== undefined ? { env: row.env } : {});
      const result = await haunt({ ...input("fixed"), ...row.input }, kit.deps);
      const text = textOf(result);
      expect(result.isError).toBe(true);
      expect(text.startsWith(`${row.code}:`)).toBe(true);
      if (row.field !== undefined) expect(text).toContain(row.field);
      for (const part of row.contains ?? []) expect(text).toContain(part);
      expect(kit.requests.count()).toBe(0);
      expect(kit.store.latest).toBeNull();
      expectNoSecrets(text);
    });
  }
});

describe("haunt: ledger_unreadable", () => {
  it("non-2xx ledger leaves the store unchanged", async () => {
    const kit = makeTestKit({}, { ledgerStatus: 500 });
    const result = await haunt(input("fixed"), kit.deps);
    expect(result.isError).toBe(true);
    expect(textOf(result).startsWith("ledger_unreadable:")).toBe(true);
    expect(kit.store.latest).toBeNull();
    expect(kit.store.running).toBe(false);
    expectNoSecrets(textOf(result));
  });

  it("a body without debits leaves the store unchanged", async () => {
    const kit = makeTestKit({}, { ledgerBody: JSON.stringify({ nope: true }) });
    const result = await haunt(input("fixed"), kit.deps);
    expect(result.isError).toBe(true);
    expect(textOf(result).startsWith("ledger_unreadable:")).toBe(true);
    expect(kit.store.latest).toBeNull();
  });
});

describe("haunt: concurrency", () => {
  it("returns haunt_busy for a second call while the first runs", async () => {
    const gate = createGate();
    const kit = makeTestKit({}, { gate });
    const first = haunt(input("fixed"), kit.deps);
    await gate.entered;
    const second = await haunt(input("fixed"), kit.deps);
    expect(second.isError).toBe(true);
    expect(textOf(second).startsWith("haunt_busy:")).toBe(true);
    expect(kit.store.latest).toBeNull();

    gate.release();
    const firstResult = await first;
    expect(firstResult.isError).toBe(false);
    expect(kit.store.latest).not.toBeNull();
    expect(kit.store.running).toBe(false);
  });
});

describe("haunt: get_report and save", () => {
  it("get_report after a haunt returns the cached report", async () => {
    const kit = makeTestKit();
    await haunt(input("fixed"), kit.deps);
    const result = await getReport(kit.deps);
    expect(result.isError).toBe(false);
    expect(JSON.parse(textOf(result))).toEqual(JSON.parse(JSON.stringify(kit.store.latest)));
  });

  it("save: true writes the Runs_File as two-space JSON with a trailing newline", async () => {
    const kit = makeTestKit();
    const result = await haunt(input("fixed", { save: true }), kit.deps);
    expect(JSON.parse(textOf(result)).saved).toBe("saved");
    const written = kit.files.files.get(RUNS_FILE);
    expect(written).toBe(JSON.stringify(kit.store.latest, null, 2) + "\n");
  });

  it("a throwing writer gives saved: failed and keeps the report cached", async () => {
    const kit = makeTestKit({ writeFile: throwingWriteFile });
    const result = await haunt(input("fixed", { save: true }), kit.deps);
    expect(result.isError).toBe(false);
    const text = textOf(result);
    expect(JSON.parse(text).saved).toBe("failed");
    expect(text).not.toContain("disk full");
    expect(kit.store.latest).not.toBeNull();
  });

  it("save omitted gives not_requested and writes nothing", async () => {
    const kit = makeTestKit({ store: createReportStore() });
    const result = await haunt(input("fixed"), kit.deps);
    expect(JSON.parse(textOf(result)).saved).toBe("not_requested");
    expect(kit.files.files.size).toBe(0);
  });
});
