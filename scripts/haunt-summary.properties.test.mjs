// Property tests (fast-check) for scripts/haunt-summary.mjs. Offline and deterministic in behaviour: no network,
// no LLM, no clock, no prior build. Generators live in scripts/testing/arbitraries.mjs, whose header lists
// what they guarantee. Every property runs at least 100 times (`arb.propertyParams`).
//
// One file, one top-level `describe`. Each property is one `it` that carries two comments right above it:
//   // Feature: ci-haunting, Property N: <title>
//   // **Validates: Requirements X**
// Shared helpers sit in the section below, so every property builds its inputs the same way.

import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { formatBugReceiptMarkdown } from "@ghost-callers/report";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  normalizeExitCode,
  normalizeMode,
  parseArgs,
  readRunReport,
  renderSummaryMarkdown,
  runHauntSummary,
} from "./haunt-summary.mjs";
import * as arb from "./testing/arbitraries.mjs";

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/** The result `readRunReport` gives for a valid report, built in memory so a property needs no file. */
const okRead = (report) => ({ status: "ok", report });

/** Runs `body(dir)` with a fresh temporary directory and removes it afterwards, whether `body` throws or not. */
async function withTempDir(body) {
  const dir = await mkdtemp(join(tmpdir(), "haunt-summary-props-"));
  try {
    return await body(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Collects what `runHauntSummary` writes to its injected stdout and stderr, so no real stream is touched. */
function collectOutput() {
  const out = [];
  const err = [];
  return {
    deps: { stdout: (text) => out.push(text), stderr: (line) => err.push(line) },
    stdout: () => out.join(""),
    stderr: () => err.join("\n"),
  };
}

// ---------------------------------------------------------------------------
// Properties
// ---------------------------------------------------------------------------

describe("haunt-summary properties", () => {
  // Feature: ci-haunting, Property 1: Header reflects the run report and arguments
  // **Validates: Requirements 9.4**
  it("Property 1: the header has the mode and exit code from the arguments and the outcome from the report", () => {
    fc.assert(
      fc.property(
        arb.runReportArb(),
        arb.validModeArb,
        fc.oneof(arb.validExitCodeArb, arb.wideExitCodeArb),
        (report, mode, exitCode) => {
          // The values travel through the script's own argument parser and normalizers, as they do from the shell.
          const args = parseArgs(arb.buildArgv({ reportPath: "report.json", mode, exitCode }));
          const output = renderSummaryMarkdown(okRead(report), normalizeMode(args.mode), normalizeExitCode(args.exitCode));
          const lines = output.split("\n");

          expect(lines.slice(0, 3)).toEqual([`Mode: ${mode}`, `Outcome: ${report.outcome}`, `Exit code: ${exitCode}`]);
          for (const prefix of ["Mode: ", "Outcome: ", "Exit code: "]) {
            expect(lines.filter((line) => line.startsWith(prefix))).toHaveLength(1);
          }
        },
      ),
      arb.propertyParams,
    );
  });

  // Feature: ci-haunting, Property 2: Receipt count and order match the haunting verdicts, including the empty case
  // **Validates: Requirements 9.5, 9.8**
  it("Property 2: one receipt per haunting verdict in verdict order, whispers add none, and no hauntings gives the empty line", () => {
    fc.assert(
      fc.property(
        // The second arbitrary has no hauntings at all (only whispers, or no verdicts), so the empty case is
        // always part of the run. The first mixes 0 to 4 hauntings with 0 to 4 whispers in any order.
        fc.oneof(arb.runReportArb({ minHauntings: 0 }), arb.runReportArb({ minHauntings: 0, maxHauntings: 0 })),
        (report) => {
          const output = renderSummaryMarkdown(okRead(report), "broken", "3");
          const lines = output.split("\n");
          const hauntings = report.verdicts.filter((verdict) => verdict.verdict === "haunting");
          const whispers = report.verdicts.filter((verdict) => verdict.verdict === "whisper");

          // Count: the generated text has no `#`, so a line starting with `## ` is exactly one receipt title.
          // Each title is `## <kind of the first evidence item>: <summary>`, in the order of the hauntings.
          const titles = lines.filter((line) => line.startsWith("## "));
          expect(titles).toHaveLength(hauntings.length);
          expect(titles.map((title) => title.slice(0, title.indexOf(":")))).toEqual(
            hauntings.map((haunting) => `## ${haunting.evidence[0].kind}`),
          );

          // Order and whisper absence: every complaint text starts with `<complaint id>: ` and the ids are
          // unique, so the markers found in the output are the receipts' complaints, in order, and nothing else.
          const markers = [...output.matchAll(/C(\d+): /g)].map((match) => `C${match[1]}`);
          expect(markers).toEqual(hauntings.map((haunting) => haunting.complaint.id));
          for (const whisper of whispers) {
            expect(output).not.toContain(whisper.complaint.text);
          }

          // The empty case: the status line is there with no receipt, and it is absent when there is a receipt.
          if (hauntings.length === 0) {
            expect(lines.filter((line) => line === "No proven hauntings.")).toHaveLength(1);
          } else {
            expect(output).not.toContain("No proven hauntings.");
          }
        },
      ),
      arb.propertyParams,
    );
  });

  // Feature: ci-haunting, Property 3: The PIN never appears in the output
  // **Validates: Requirements 9.7**
  //
  // The PIN domain is limited, on purpose. `formatBugReceiptMarkdown` masks the PIN only where it is a
  // standalone digit run, and it prints the phone number, seed, persona id, service code and elapsed time
  // unmasked. A PIN such as `2348` or `0000` is a substring of the synthetic phone number, so the claim
  // "no occurrence of the PIN" cannot hold for every 4-digit string. `arb.pinArb` therefore starts the PIN with
  // 1, 5, 6, 7 or 9. Seeds stay below 1000 and elapsed times below 1000 s, and `arb.outcomeArb` has no digits,
  // so none of those fields can contain a PIN either. For the same reason the exit code is `arb.validExitCodeArb`
  // (at most 3 digits), not `arb.wideExitCodeArb`. Within that domain the assertion is exact: the output holds
  // no occurrence of the PIN at all.
  it("Property 3: the PIN never appears in the output, in process or through runHauntSummary", async () => {
    await withTempDir(async (dir) => {
      let runNo = 0;
      let runsWithPinInHauntingText = 0;

      await fc.assert(
        fc.asyncProperty(
          // At least one haunting, so every run prints receipts (the only place the PIN could leak from).
          arb.runReportArb({ minHauntings: 1 }),
          arb.validModeArb,
          arb.validExitCodeArb,
          async (report, mode, exitCode) => {
            const pin = report.trace.goal.facts.pin;
            expect(typeof pin).toBe("string");
            expect(pin.length).toBeGreaterThan(0);

            // Track how often the PIN really is in text a receipt prints, so the masking is exercised and the
            // property is not true only because the PIN never showed up.
            const hauntings = report.verdicts.filter((verdict) => verdict.verdict === "haunting");
            if (
              hauntings.some(
                (haunting) =>
                  haunting.complaint.text.includes(pin) || haunting.evidence.some((item) => item.summary.includes(pin)),
              )
            ) {
              runsWithPinInHauntingText += 1;
            }

            // In process: the renderer alone.
            const output = renderSummaryMarkdown(okRead(report), mode, exitCode);
            expect(output).toMatch(/^## /m);
            expect(output).not.toContain(pin);

            // Through the entry point, with a real report file: once to stdout, once to a step-summary file.
            runNo += 1;
            const reportPath = join(dir, `report-${runNo}.json`);
            const summaryPath = join(dir, `summary-${runNo}.md`);
            await writeFile(reportPath, JSON.stringify(report), "utf8");
            const argv = arb.buildArgv({ reportPath, mode, exitCode });

            const toStdout = collectOutput();
            await runHauntSummary(argv, {}, toStdout.deps);
            const toFile = collectOutput();
            await runHauntSummary(argv, { GITHUB_STEP_SUMMARY: summaryPath }, toFile.deps);
            const fileText = await readFile(summaryPath, "utf8");

            // Both channels carry the same receipts as the in-process render, so the PIN check below is not
            // passing on empty text.
            expect(toStdout.stdout()).toBe(output);
            expect(fileText).toBe(output);
            for (const text of [toStdout.stdout(), toStdout.stderr(), toFile.stdout(), toFile.stderr(), fileText]) {
              expect(text).not.toContain(pin);
            }
          },
        ),
        arb.propertyParams,
      );

      expect(runsWithPinInHauntingText).toBeGreaterThan(0);
    });
    // Each of the 100 runs writes a report file, runs the script twice and reads a summary file back. That took
    // about 6.6 s on a Windows dev machine (the in-process renders of Property 2 take about 0.1 s), above vitest's
    // 5 s default. The explicit limit leaves room for a slow runner, and a hang still fails at it.
  }, 60_000);

  // Feature: ci-haunting, Property 4: Only the allowed content appears
  // **Validates: Requirements 9.9**
  //
  // The script reads only `outcome`, `verdicts` and `trace`. A sentinel planted in any other field
  // (`arb.UNREAD_REPORT_FIELDS`) must not reach the output, and the output must not change at all: the render is
  // independent of those fields. The sentinels are `sentinel-<uuid>` strings, distinct per field, and the
  // generators never produce `sentinel-` (their text is plain words, short numbers and PIN mentions), so a
  // sentinel in the output can only have come from the planted field. The test also checks that the sentinel is
  // not in the unplanted report to begin with, and that the planting really landed in the planted copy.
  //
  // `evidence` needs care. The top-level `report.evidence` is only a flat copy of the evidence of the haunting
  // verdicts. The receipt formatter reads the evidence that sits on each verdict (`verdict.evidence`), never the
  // top-level list, and `plantSentinel` appends `{ note }` to the top-level list only. So the sentinel must stay
  // out of the receipts, while the evidence the receipts print legitimately (kind, summary, ids) is unchanged.
  // `ledgerDebits` is likewise separate from the `debits` inside a `double_charge` evidence item on a verdict.
  it("Property 4: a sentinel planted in a field the script must not read never appears, and the output is unchanged", () => {
    const fields = arb.UNREAD_REPORT_FIELDS;
    let runsWithReceipts = 0;

    fc.assert(
      fc.property(
        // Half the runs have at least one haunting, so receipts are printed; the rest can have none.
        fc.oneof(arb.runReportArb(), arb.runReportArb({ minHauntings: 1 })),
        fc.uniqueArray(arb.sentinelArb, { minLength: fields.length, maxLength: fields.length }),
        (report, sentinels) => {
          const sentinelFor = Object.fromEntries(fields.map((field, index) => [field, sentinels[index]]));
          const baseline = renderSummaryMarkdown(okRead(report), "broken", "3");
          if (/^## /m.test(baseline)) runsWithReceipts += 1;

          // No sentinel exists in the report before planting, so none can be legitimate content.
          const reportJson = JSON.stringify(report);
          for (const field of fields) {
            expect(reportJson).not.toContain(sentinelFor[field]);
          }

          // One field at a time, so a leak names the field.
          for (const field of fields) {
            const planted = arb.plantSentinel(report, field, sentinelFor[field]);
            expect(JSON.stringify(planted), `planting in ${field} did not land`).toContain(sentinelFor[field]);
            const output = renderSummaryMarkdown(okRead(planted), "broken", "3");
            expect(output, `sentinel planted in ${field}`).not.toContain(sentinelFor[field]);
            expect(output, `output with a sentinel planted in ${field}`).toBe(baseline);
          }

          // All fields at once, each with its own sentinel.
          const plantedAll = fields.reduce((acc, field) => arb.plantSentinel(acc, field, sentinelFor[field]), report);
          const outputAll = renderSummaryMarkdown(okRead(plantedAll), "broken", "3");
          for (const field of fields) {
            expect(outputAll, `sentinel planted in ${field}`).not.toContain(sentinelFor[field]);
          }
          expect(outputAll).toBe(baseline);
        },
      ),
      arb.propertyParams,
    );

    // The property is not true only because no receipt was ever printed.
    expect(runsWithReceipts).toBeGreaterThan(0);
  });

  // Feature: ci-haunting, Property 5: Malformed report content is classified, never crashes the render
  // **Validates: Requirements 10.2**
  //
  // `arb.malformedReportContentArb` yields text that is not JSON (fixed bad texts, random strings, truncated valid
  // reports) and valid JSON that lacks a string `outcome`, an array `verdicts` or an object `trace` (including
  // arrays, scalars and `{}`). Each text goes to a real file, and `readRunReport` must resolve (never reject) with
  // exactly `{ status: "unreadable" }`. The renderer then gives the header `Outcome: unreadable report`, one status
  // line saying the report could not be read, and nothing else: no `## ` receipt title, no "No proven hauntings."
  // line (that one belongs to a readable report), no "no report" outcome. A path that names no file is the other
  // case: `{ status: "no_report" }`, header `Outcome: no report`, again with no receipt.
  it("Property 5: malformed report content reads as unreadable and renders with no receipt, a missing file reads as no_report", async () => {
    await withTempDir(async (dir) => {
      let runNo = 0;
      let runsNotJson = 0;
      let runsJsonButIncomplete = 0;

      await fc.assert(
        fc.asyncProperty(arb.malformedReportContentArb, arb.validModeArb, arb.validExitCodeArb, async (content, mode, exitCode) => {
          // Track both classes of malformed content, so the property is not true on only one of them.
          try {
            JSON.parse(content);
            runsJsonButIncomplete += 1;
          } catch {
            runsNotJson += 1;
          }

          runNo += 1;
          const reportPath = join(dir, `report-${runNo}.json`);
          await writeFile(reportPath, content, "utf8");

          // Reading: never throws, and the classification is exact.
          const read = await readRunReport(reportPath);
          expect(read).toEqual({ status: "unreadable" });

          // Rendering: never throws, names the report as unreadable and prints no receipt.
          const output = renderSummaryMarkdown(read, mode, exitCode);
          const lines = output.split("\n");
          expect(lines.slice(0, 3)).toEqual([`Mode: ${mode}`, "Outcome: unreadable report", `Exit code: ${exitCode}`]);
          expect(lines.filter((line) => line.startsWith("Outcome: "))).toHaveLength(1);
          expect(lines).toContain("The report could not be read.");
          expect(lines.filter((line) => line.startsWith("## "))).toEqual([]);
          expect(output).not.toContain("No proven hauntings.");
          expect(output).not.toContain("Bug receipt unavailable");
          expect(lines.filter((line) => line !== "")).toHaveLength(4);

          // The same content through the entry point: the summary is the same text, and it does not throw.
          const run = collectOutput();
          const result = await runHauntSummary(arb.buildArgv({ reportPath, mode, exitCode }), {}, run.deps);
          expect(result).toEqual({ exitCode: 0 });
          expect(run.stdout()).toBe(output);
          expect(run.stderr()).toBe("");

          // A path with no file behind it is `no_report`, not `unreadable`, and prints no receipt either.
          const missingPath = join(dir, `missing-${runNo}.json`);
          const missing = await readRunReport(missingPath);
          expect(missing).toEqual({ status: "no_report" });
          const missingOutput = renderSummaryMarkdown(missing, mode, exitCode);
          const missingLines = missingOutput.split("\n");
          expect(missingLines.slice(0, 3)).toEqual([`Mode: ${mode}`, "Outcome: no report", `Exit code: ${exitCode}`]);
          expect(missingLines.filter((line) => line.startsWith("## "))).toEqual([]);
          expect(missingOutput).not.toContain("unreadable");
        }),
        arb.propertyParams,
      );

      expect(runsNotJson).toBeGreaterThan(0);
      expect(runsJsonButIncomplete).toBeGreaterThan(0);
    });
    // Each of the 100 runs writes one file and reads it, renders, runs the script once and reads a missing path.
    // The explicit limit is the same one Property 3 uses, for the same reason: file I/O across 100 runs on a slow
    // Windows runner can pass vitest's 5 s default, and a hang still fails at it.
  }, 60_000);

  // Feature: ci-haunting, Property 6: Missing or invalid arguments fall back to "unknown"
  // **Validates: Requirements 10.3, 10.4**
  //
  // The rules, from scripts/haunt-summary.mjs: `normalizeMode` keeps a value only when it is exactly `broken` or
  // `fixed`, and `normalizeExitCode` keeps a value only when it is a plain run of ASCII digits (`/^[0-9]+$/`).
  // Everything else, including an omitted flag, becomes `unknown`, and the header prints only that normalized
  // value, never the raw text. `arb.malformedModeArb` and `arb.malformedExitCodeArb` cover omitted flags, empty
  // and padded values, signs, decimals, exponents, hex, and Arabic and fullwidth digits. The few hostile values
  // added here carry a line break or Markdown, so if the raw text were ever printed it would forge a header line
  // or inject a heading, and the exact-header checks below would catch it.
  //
  // Each run crosses a bad and a good value for both flags (four argument pairs), so valid values are checked to
  // pass through unchanged and the property is not true only because everything falls back. Each pair goes through
  // the script's own parser and normalizers, as from the shell, then into the renderer with a valid report. The
  // same raw values also go straight into the renderer, which normalizes them again. Finally the pair goes through
  // `runHauntSummary` with no `--report` and an explicit empty env (so the text goes to the injected stdout and
  // `process.env` is never read). That path needs no file, and it must read as `no report` and not throw.
  it("Property 6: a missing or invalid --mode or --exit-code reads as unknown, valid values pass through, and a missing --report reads as no report", async () => {
    const hostileTextArb = fc.constantFrom(
      "broken\nOutcome: goal_reached",
      "fixed\nExit code: 0",
      "3\nMode: broken",
      "3\r\nOutcome: no report",
      "\n## Bug receipt",
      "# heading",
      "**bold** `code`",
      "| a | b |",
      "[link](target)",
    );
    const badModeArb = fc.oneof(arb.malformedModeArb, hostileTextArb);
    const badExitCodeArb = fc.oneof(arb.malformedExitCodeArb, hostileTextArb);
    const anyValidExitCodeArb = fc.oneof(arb.validExitCodeArb, arb.wideExitCodeArb);

    const hasLineBreak = (value) => typeof value === "string" && /[\r\n]/.test(value);
    let runsWithOmittedMode = 0;
    let runsWithOmittedExitCode = 0;
    let runsWithLineBreak = 0;

    /** The header is exactly the first three lines, and each header prefix starts exactly one line. */
    const expectHeader = (output, expectedHeader) => {
      const lines = output.split("\n");
      expect(lines.slice(0, 3)).toEqual(expectedHeader);
      for (const prefix of ["Mode: ", "Outcome: ", "Exit code: "]) {
        expect(lines.filter((line) => line.startsWith(prefix))).toHaveLength(1);
      }
    };

    await fc.assert(
      fc.asyncProperty(
        arb.runReportArb(),
        badModeArb,
        badExitCodeArb,
        arb.validModeArb,
        anyValidExitCodeArb,
        async (report, badMode, badExitCode, goodMode, goodExitCode) => {
          if (badMode === undefined) runsWithOmittedMode += 1;
          if (badExitCode === undefined) runsWithOmittedExitCode += 1;
          if (hasLineBreak(badMode) || hasLineBreak(badExitCode)) runsWithLineBreak += 1;

          const modes = [
            { raw: badMode, expected: "unknown" },
            { raw: goodMode, expected: goodMode },
          ];
          const exitCodes = [
            { raw: badExitCode, expected: "unknown" },
            { raw: goodExitCode, expected: goodExitCode },
          ];

          for (const mode of modes) {
            for (const exitCode of exitCodes) {
              // The normalizers alone, including an omitted (undefined) value.
              expect(normalizeMode(mode.raw)).toBe(mode.expected);
              expect(normalizeExitCode(exitCode.raw)).toBe(exitCode.expected);

              // Through the argument parser, as the values arrive from the shell. An undefined value leaves its
              // flag out of the argv, and `--report` is always left out here.
              const args = parseArgs(arb.buildArgv({ mode: mode.raw, exitCode: exitCode.raw }));
              expect(args.reportPath).toBeUndefined();
              expect(normalizeMode(args.mode)).toBe(mode.expected);
              expect(normalizeExitCode(args.exitCode)).toBe(exitCode.expected);

              // Rendering a valid report: the header shows only the normalized values, nothing else changes.
              const expectedHeader = [`Mode: ${mode.expected}`, `Outcome: ${report.outcome}`, `Exit code: ${exitCode.expected}`];
              const output = renderSummaryMarkdown(okRead(report), normalizeMode(args.mode), normalizeExitCode(args.exitCode));
              expectHeader(output, expectedHeader);

              // Raw values straight into the renderer give the same text, and the text is identical to the one
              // for the literal fallback values, so no raw text reaches the output anywhere.
              expect(renderSummaryMarkdown(okRead(report), mode.raw, exitCode.raw)).toBe(output);
              expect(renderSummaryMarkdown(okRead(report), mode.expected, exitCode.expected)).toBe(output);

              // No `--report`: the read result is `no_report`, the entry point resolves with exit code 0 and
              // writes the no-report summary to stdout, with the same header rules and no receipt.
              await expect(readRunReport(args.reportPath)).resolves.toEqual({ status: "no_report" });
              const run = collectOutput();
              const result = await runHauntSummary(arb.buildArgv({ mode: mode.raw, exitCode: exitCode.raw }), {}, run.deps);
              expect(result).toEqual({ exitCode: 0 });
              const text = run.stdout();
              expectHeader(text, [`Mode: ${mode.expected}`, "Outcome: no report", `Exit code: ${exitCode.expected}`]);
              expect(text.split("\n")).toContain("Ghost Callers wrote no report for this attempt.");
              expect(text.split("\n").filter((line) => line.startsWith("## "))).toEqual([]);
              expect(text.split("\n").filter((line) => line !== "")).toHaveLength(4);
              expect(text).toBe(renderSummaryMarkdown({ status: "no_report" }, mode.expected, exitCode.expected));
              expect(run.stderr()).toBe("");
            }
          }
        },
      ),
      arb.propertyParams,
    );

    // The property is not true only because the interesting inputs never came up.
    expect(runsWithOmittedMode).toBeGreaterThan(0);
    expect(runsWithOmittedExitCode).toBeGreaterThan(0);
    expect(runsWithLineBreak).toBeGreaterThan(0);
  });

  // Feature: ci-haunting, Property 7: A failing receipt formatter is isolated to its own haunting
  // **Validates: Requirements 10.5**
  //
  // The rules, from scripts/haunt-summary.mjs: the renderer calls the formatter once per haunting verdict, in
  // order. A formatter that throws, or returns anything but a string, gives the line
  // `Bug receipt unavailable for haunting <n>` for that haunting only, where `<n>` counts the haunting verdicts
  // alone (whispers are not counted). The other hauntings keep their real receipt, and the error is never
  // printed. Three cases, each with a different way to fail:
  //
  // 1. The real `formatBugReceiptMarkdown` behind a wrapper that throws for the hauntings picked by a boolean
  //    mask. The thrown value carries a unique sentinel, which must not reach the output.
  // 2. The same wrapper, but the failing hauntings return a non-string (`undefined`, `null`, numbers, objects
  //    whose text would contain a sentinel if the script ever printed them). That counts as a failure too.
  // 3. No wrapper at all: haunting-shaped objects from `arb.unformattableHauntingArb`, which make the real
  //    formatter throw by themselves, are mixed into the verdicts and the script's default formatter is used.
  //
  // The expectations come from the real formatter, called in the test on each non-failing haunting: slot `i` is
  // either the unavailable line for `i + 1` or that haunting's real receipt, and the slots must appear in the
  // output in the verdict order. The generated text has no `#`, so a line starting with `## ` is one receipt
  // title, and every complaint text starts with `C<id>: `, so the `C<n>: ` markers in the output are exactly the
  // complaints of the receipts that rendered.
  it("Property 7: a formatter that fails for some hauntings leaves the others' receipts intact, with one unavailable line per failure", () => {
    const MAX_HAUNTINGS = 6;
    const isHaunting = (verdict) => verdict.verdict === "haunting";
    const maskArb = fc.array(fc.boolean(), { minLength: MAX_HAUNTINGS, maxLength: MAX_HAUNTINGS });
    const hauntingReportArb = arb.runReportArb({ minHauntings: 1, maxHauntings: MAX_HAUNTINGS });

    // Ways a formatter can fail by returning something that is not a string. Variants 5 to 10 would put the
    // sentinel in the output if the script ever printed the value instead of falling back.
    const NON_STRING_VARIANTS = 11;
    const nonStringFor = (variant, sentinel) => {
      switch (variant) {
        case 0:
          return undefined;
        case 1:
          return null;
        case 2:
          return 42;
        case 3:
          return true;
        case 4:
          return {};
        case 5:
          return [sentinel];
        case 6:
          return { toString: () => sentinel };
        case 7:
          return new String(sentinel);
        case 8:
          return Symbol(sentinel);
        case 9:
          return () => sentinel;
        default:
          return { receipt: sentinel };
      }
    };
    // Ways a formatter can throw: an Error, a bare string, a plain object and nothing at all.
    const throwFor = (kind, sentinel) => {
      switch (kind) {
        case 0:
          throw new Error(`receipt failed ${sentinel}`);
        case 1:
          throw `receipt failed ${sentinel}`;
        case 2:
          throw { message: `receipt failed ${sentinel}` };
        default:
          throw undefined;
      }
    };

    /**
     * Renders `report` and checks everything Property 7 promises. `failing` is the set of haunting verdict
     * objects whose formatting fails. `formatReceipt` is the formatter to inject; when it is undefined the
     * script's default formatter is used. `forbidden` lists text that must not appear in the output.
     */
    const expectIsolation = ({ report, mode, exitCode, failing, formatReceipt, forbidden }) => {
      // The renderer must call the formatter once per haunting verdict, in order, whether earlier calls failed.
      const calls = [];
      const recorder =
        formatReceipt === undefined
          ? undefined
          : (haunting, trace) => {
              calls.push(haunting);
              return formatReceipt(haunting, trace);
            };

      let output = "";
      expect(() => {
        output = renderSummaryMarkdown(okRead(report), mode, exitCode, recorder);
      }).not.toThrow();

      const hauntings = report.verdicts.filter(isHaunting);
      const whispers = report.verdicts.filter((verdict) => verdict.verdict === "whisper");
      expect(hauntings.length).toBeGreaterThanOrEqual(1);
      if (recorder !== undefined) {
        expect(calls).toHaveLength(hauntings.length);
        hauntings.forEach((haunting, index) => expect(calls[index]).toBe(haunting));
      }

      // The header is untouched by the failures.
      const lines = output.split("\n");
      expect(lines.slice(0, 3)).toEqual([`Mode: ${mode}`, `Outcome: ${report.outcome}`, `Exit code: ${exitCode}`]);
      expect(output).not.toContain("No proven hauntings.");

      // Slot `i` is the unavailable line for haunting `i + 1` or that haunting's real receipt.
      const slots = hauntings.map((haunting, index) =>
        failing.has(haunting) ? `Bug receipt unavailable for haunting ${index + 1}` : formatBugReceiptMarkdown(haunting, report.trace),
      );
      const okHauntings = hauntings.filter((haunting) => !failing.has(haunting));

      // Exactly one unavailable line per failing haunting, numbered among the hauntings only, and no other.
      const expectedUnavailable = hauntings.flatMap((haunting, index) =>
        failing.has(haunting) ? [`Bug receipt unavailable for haunting ${index + 1}`] : [],
      );
      expect(lines.filter((line) => line.startsWith("Bug receipt unavailable"))).toEqual(expectedUnavailable);

      // Every slot is in the output, in verdict order, each followed by the blank line that separates blocks.
      let from = 0;
      slots.forEach((slot, index) => {
        const at = output.indexOf(`${slot}\n\n`, from);
        expect(at, `slot ${index + 1} is missing or out of order`).toBeGreaterThanOrEqual(from);
        from = at + slot.length;
      });

      // One receipt title per rendering haunting, and the complaints printed are theirs, in order.
      expect(lines.filter((line) => line.startsWith("## "))).toHaveLength(okHauntings.length);
      const markers = [...output.matchAll(/C(\d+): /g)].map((match) => `C${match[1]}`);
      expect(markers).toEqual(okHauntings.map((haunting) => haunting.complaint.id));

      // Whispers print nothing, and a failing haunting prints nothing of its own.
      for (const whisper of whispers) {
        expect(output).not.toContain(whisper.complaint.text);
      }
      for (const haunting of hauntings) {
        const text = haunting.complaint?.text;
        if (failing.has(haunting) && typeof text === "string") expect(output).not.toContain(text);
      }

      // What went wrong is never printed.
      for (const text of forbidden) {
        expect(output).not.toContain(text);
      }

      return { hauntings, okHauntings };
    };

    // Counters for what the three cases covered, so the property is not true only because no failure,
    // no surviving receipt or no whisper ever came up.
    const covered = {
      thrown: { withFailing: 0, withFailingAndOk: 0, withFailingAndWhisper: 0, lateFailureWithOkBefore: 0 },
      nonString: { withFailing: 0, withFailingAndOk: 0 },
      unformattable: { withFailing: 0, withFailingAndOk: 0, withFailingAndWhisper: 0 },
    };

    // Case 1: the real formatter, made to throw for the masked hauntings.
    fc.assert(
      fc.property(
        hauntingReportArb,
        maskArb,
        fc.nat(3),
        arb.sentinelArb,
        arb.validModeArb,
        arb.validExitCodeArb,
        (report, mask, throwKind, sentinel, mode, exitCode) => {
          const hauntings = report.verdicts.filter(isHaunting);
          const failing = new Set(hauntings.filter((_, index) => mask[index]));
          const throwing = (haunting, trace) => {
            if (failing.has(haunting)) throwFor(throwKind, sentinel);
            return formatBugReceiptMarkdown(haunting, trace);
          };

          const { okHauntings } = expectIsolation({
            report,
            mode,
            exitCode,
            failing,
            formatReceipt: throwing,
            forbidden: [sentinel, "receipt failed"],
          });

          if (failing.size > 0) {
            covered.thrown.withFailing += 1;
            if (okHauntings.length > 0) covered.thrown.withFailingAndOk += 1;
            if (report.verdicts.some((verdict) => verdict.verdict === "whisper")) covered.thrown.withFailingAndWhisper += 1;
            // A failure that comes after a rendered receipt, so numbering past a success is exercised.
            if (hauntings.some((haunting, index) => failing.has(haunting) && hauntings.slice(0, index).some((h) => !failing.has(h)))) {
              covered.thrown.lateFailureWithOkBefore += 1;
            }
          }
        },
      ),
      arb.propertyParams,
    );

    // Case 2: the real formatter, but the masked hauntings come back as a non-string.
    fc.assert(
      fc.property(
        hauntingReportArb,
        maskArb,
        fc.array(fc.nat(NON_STRING_VARIANTS - 1), { minLength: MAX_HAUNTINGS, maxLength: MAX_HAUNTINGS }),
        arb.sentinelArb,
        arb.validModeArb,
        arb.validExitCodeArb,
        (report, mask, variants, sentinel, mode, exitCode) => {
          const hauntings = report.verdicts.filter(isHaunting);
          const failing = new Set(hauntings.filter((_, index) => mask[index]));
          const returningNonString = (haunting, trace) =>
            failing.has(haunting)
              ? nonStringFor(variants[hauntings.indexOf(haunting)] ?? 0, sentinel)
              : formatBugReceiptMarkdown(haunting, trace);

          const { okHauntings } = expectIsolation({
            report,
            mode,
            exitCode,
            failing,
            formatReceipt: returningNonString,
            forbidden: [sentinel],
          });

          if (failing.size > 0) {
            covered.nonString.withFailing += 1;
            if (okHauntings.length > 0) covered.nonString.withFailingAndOk += 1;
          }
        },
      ),
      arb.propertyParams,
    );

    // Case 3: unformattable hauntings mixed into the verdicts, the script's own default formatter.
    fc.assert(
      fc.property(
        arb.runReportArb({ maxHauntings: 4 }),
        fc.array(fc.record({ verdict: arb.unformattableHauntingArb, at: fc.nat(100) }), { minLength: 1, maxLength: 4 }),
        arb.validModeArb,
        arb.validExitCodeArb,
        (base, unformattable, mode, exitCode) => {
          const verdicts = [...base.verdicts];
          for (const { verdict, at } of unformattable) verdicts.splice(at % (verdicts.length + 1), 0, verdict);
          const report = { ...base, verdicts };
          const failing = new Set(unformattable.map((entry) => entry.verdict));

          // These objects must make the real formatter throw by themselves, or the case proves nothing.
          for (const verdict of failing) {
            expect(() => formatBugReceiptMarkdown(verdict, report.trace)).toThrow();
          }

          const { okHauntings } = expectIsolation({
            report,
            mode,
            exitCode,
            failing,
            formatReceipt: undefined,
            forbidden: ["TypeError", "Cannot read"],
          });

          covered.unformattable.withFailing += 1;
          if (okHauntings.length > 0) covered.unformattable.withFailingAndOk += 1;
          if (base.verdicts.some((verdict) => verdict.verdict === "whisper")) covered.unformattable.withFailingAndWhisper += 1;
        },
      ),
      arb.propertyParams,
    );

    // The property is not true only because the interesting inputs never came up.
    expect(covered.thrown.withFailing).toBeGreaterThan(0);
    expect(covered.thrown.withFailingAndOk).toBeGreaterThan(0);
    expect(covered.thrown.withFailingAndWhisper).toBeGreaterThan(0);
    expect(covered.thrown.lateFailureWithOkBefore).toBeGreaterThan(0);
    expect(covered.nonString.withFailing).toBeGreaterThan(0);
    expect(covered.nonString.withFailingAndOk).toBeGreaterThan(0);
    expect(covered.unformattable.withFailing).toBeGreaterThan(0);
    expect(covered.unformattable.withFailingAndOk).toBeGreaterThan(0);
    expect(covered.unformattable.withFailingAndWhisper).toBeGreaterThan(0);
  });

  // Feature: ci-haunting, Property 8: The script never throws and always exits 0
  // **Validates: Requirements 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7**
  //
  // The umbrella over Properties 5, 6 and 7: every kind of bad input at once, through the full `runHauntSummary`.
  // Each run picks one value from each of four independent choices:
  //
  //   report   a valid report file, malformed content in a file (not JSON, or JSON without `outcome`, `verdicts`
  //            or `trace`), a path with no file behind it, an empty `--report` value, or no `--report` at all
  //   args     `--mode` and `--exit-code`, each valid, malformed or omitted
  //   target   `GITHUB_STEP_SUMMARY` unset (stdout), a writable file, or an unwritable target (the temp directory
  //            itself, which `appendFile` cannot open for writing)
  //   formatter the default receipt formatter, one that throws for some hauntings, or one that returns a
  //            non-string for some hauntings
  //
  // What every run must satisfy: `runHauntSummary` resolves (it never rejects) with exactly `{ exitCode: 0 }`,
  // and `process.exitCode` is the value it had before the call. The script sets `process.exitCode = 0` only in its
  // `isMain` guard, which does not run under Vitest, so `runHauntSummary` itself must leave it alone. The
  // process-level exit (a real `node scripts/haunt-summary.mjs` run) is not exercised here: it needs the built
  // `@ghost-callers/report`, and this test must run with no build.
  //
  // Stdout or a writable file: stderr is empty, and the text written is exactly what `renderSummaryMarkdown`
  // gives in process for the same read result, mode, exit code and formatter. The read result is known by
  // construction (a valid report reads as itself, malformed content as `unreadable`, anything with no file as
  // `no_report`), so the expected text does not come from the file reader. The header is checked on its own
  // too, and the PIN of a valid report is absent. The exit code is `arb.validExitCodeArb`, at most 3 digits, and
  // not `arb.wideExitCodeArb`, for the reason given on Property 3: a wide exit code could contain the PIN.
  //
  // Unwritable target: nothing goes to stdout, and stderr gets exactly one line. That line must not depend on the
  // input at all, so it is compared with the line the same unwritable target gives when the script is run with no
  // arguments (a fixed generic message). On top of that, the report content, outcome, PIN, report path, raw
  // argument values and temp directory path are checked not to appear. A value is skipped from that second check
  // when it is a substring of the generic line itself (an outcome such as `step` or an empty string would match
  // by chance); the equality check covers those.
  it("Property 8: bad reports, bad arguments, an unwritable target and a failing formatter together still resolve with exit code 0", async () => {
    const MAX_HAUNTINGS = 4; // the default of `arb.runReportArb`
    const isHaunting = (verdict) => verdict.verdict === "haunting";
    const throwFor = (kind) => {
      switch (kind) {
        case 0:
          throw new Error("receipt formatter failed");
        case 1:
          throw "receipt formatter failed";
        default:
          throw undefined;
      }
    };

    const scenarioArb = fc.record({
      source: fc.oneof(
        { weight: 3, arbitrary: fc.constant("valid") },
        { weight: 2, arbitrary: fc.constant("malformed") },
        { weight: 1, arbitrary: fc.constant("missing") },
        { weight: 1, arbitrary: fc.constant("emptyPath") },
        { weight: 1, arbitrary: fc.constant("omitted") },
      ),
      report: arb.runReportArb(),
      content: arb.malformedReportContentArb,
      mode: fc.oneof(arb.validModeArb, arb.malformedModeArb),
      exitCode: fc.oneof(arb.validExitCodeArb, arb.malformedExitCodeArb),
      target: fc.constantFrom("stdout", "file", "unwritable"),
      formatter: fc.constantFrom("default", "throws", "nonString"),
      mask: fc.array(fc.boolean(), { minLength: MAX_HAUNTINGS, maxLength: MAX_HAUNTINGS }),
      throwKind: fc.nat(2),
      nonString: fc.constantFrom(undefined, null, 42, true, {}, ["receipt"]),
    });

    const exitCodeBefore = process.exitCode;

    await withTempDir(async (dir) => {
      // The generic line the script gives for this unwritable target when it has no input to leak.
      const baseline = collectOutput();
      await expect(runHauntSummary([], { GITHUB_STEP_SUMMARY: dir }, baseline.deps)).resolves.toEqual({ exitCode: 0 });
      const baselineLine = baseline.stderr();
      expect(baseline.stdout()).toBe("");
      expect(baselineLine).not.toBe("");
      expect(baselineLine).not.toMatch(/[\r\n]/);

      let runNo = 0;
      const seen = { sources: new Set(), targets: new Set(), formatters: new Set(), modes: new Set(), exitCodes: new Set() };
      let unwritableWithReceipts = 0;
      let failingFormatterHits = 0;

      await fc.assert(
        fc.asyncProperty(scenarioArb, async (scenario) => {
          const { source, report, content, target, formatter } = scenario;
          runNo += 1;
          const label = `run ${runNo}: ${source} report, ${target} target, ${formatter} formatter`;
          const reportFile = join(dir, `report-${runNo}.json`);
          const summaryFile = join(dir, `summary-${runNo}.md`);

          // The report: what is on disk, what `--report` says, and what the script must read from it.
          let reportArg;
          let expectedRead;
          switch (source) {
            case "valid":
              await writeFile(reportFile, JSON.stringify(report), "utf8");
              reportArg = reportFile;
              expectedRead = okRead(report);
              break;
            case "malformed":
              await writeFile(reportFile, content, "utf8");
              reportArg = reportFile;
              expectedRead = { status: "unreadable" };
              break;
            case "missing":
              reportArg = join(dir, `missing-${runNo}.json`);
              expectedRead = { status: "no_report" };
              break;
            case "emptyPath":
              reportArg = "";
              expectedRead = { status: "no_report" };
              break;
            case "omitted":
              reportArg = undefined;
              expectedRead = { status: "no_report" };
              break;
          }

          // The formatter. A haunting is picked to fail by its complaint id, which is unique in a report and
          // survives the JSON round trip through the file. The same function is used in process and by the script.
          const hauntings = source === "valid" ? report.verdicts.filter(isHaunting) : [];
          const failing = new Set(hauntings.filter((_, index) => scenario.mask[index] === true).map((haunting) => haunting.complaint.id));
          const failingFormatter = (haunting, trace) => {
            if (failing.has(haunting?.complaint?.id)) {
              if (formatter === "throws") throwFor(scenario.throwKind);
              return scenario.nonString;
            }
            return formatBugReceiptMarkdown(haunting, trace);
          };
          const formatReceipt = formatter === "default" ? undefined : failingFormatter;

          // The call. Explicit env objects only: `process.env` is never read.
          const argv = arb.buildArgv({ reportPath: reportArg, mode: scenario.mode, exitCode: scenario.exitCode });
          const env = target === "stdout" ? {} : { GITHUB_STEP_SUMMARY: target === "file" ? summaryFile : dir };
          const run = collectOutput();
          const deps = formatReceipt === undefined ? run.deps : { ...run.deps, formatReceipt };

          await expect(runHauntSummary(argv, env, deps), label).resolves.toEqual({ exitCode: 0 });
          expect(process.exitCode, label).toBe(exitCodeBefore);

          const mode = normalizeMode(scenario.mode);
          const exitCode = normalizeExitCode(scenario.exitCode);
          const pin = source === "valid" ? report.trace.goal.facts.pin : undefined;

          if (target === "unwritable") {
            // Nothing on stdout, and one line on stderr that is the same whatever the input was.
            expect(run.stdout(), label).toBe("");
            const line = run.stderr();
            expect(line, label).toBe(baselineLine);
            expect(line, label).not.toMatch(/[\r\n]/);

            const forbidden = [
              pin,
              source === "valid" ? report.outcome : undefined,
              source === "valid" ? JSON.stringify(report) : undefined,
              ...hauntings.map((haunting) => haunting.complaint.text),
              source === "malformed" ? content : undefined,
              reportArg,
              scenario.mode,
              scenario.exitCode,
              dir,
            ].filter((value) => typeof value === "string" && value !== "" && !baselineLine.includes(value));
            for (const value of forbidden) {
              expect(line, `${label}: stderr must not contain ${JSON.stringify(value)}`).not.toContain(value);
            }

            if (source === "valid" && hauntings.length > 0) unwritableWithReceipts += 1;
          } else {
            // Stdout or a writable file: no stderr, and the text is the in-process render.
            expect(run.stderr(), label).toBe("");
            let written = run.stdout();
            if (target === "file") {
              expect(run.stdout(), label).toBe("");
              written = await readFile(summaryFile, "utf8");
            }

            const expected = renderSummaryMarkdown(expectedRead, mode, exitCode, formatReceipt);
            expect(written, label).toBe(expected);

            const outcome =
              expectedRead.status === "ok" ? report.outcome : expectedRead.status === "unreadable" ? "unreadable report" : "no report";
            expect(written.split("\n").slice(0, 3), label).toEqual([`Mode: ${mode}`, `Outcome: ${outcome}`, `Exit code: ${exitCode}`]);
            if (pin !== undefined) expect(written, label).not.toContain(pin);
          }

          if (formatter !== "default" && failing.size > 0) failingFormatterHits += 1;
          seen.sources.add(source);
          seen.targets.add(target);
          seen.formatters.add(formatter);
          seen.modes.add(mode);
          seen.exitCodes.add(exitCode === "unknown" ? "unknown" : "digits");
        }),
        arb.propertyParams,
      );

      // The property is not true only because a kind of input never came up.
      expect(seen.sources.size).toBe(5);
      expect(seen.targets.size).toBe(3);
      expect(seen.formatters.size).toBe(3);
      expect(seen.modes.size).toBe(3);
      expect(seen.exitCodes.size).toBe(2);
      expect(unwritableWithReceipts).toBeGreaterThan(0);
      expect(failingFormatterHits).toBeGreaterThan(0);
    });

    expect(process.exitCode).toBe(exitCodeBefore);
    // Each of the 100 runs writes at most one report file, runs the script once and reads one summary file back.
    // That took about 2.4 to 2.7 s on a Windows dev machine, under vitest's 5 s default but too close to it for a
    // slow runner. The explicit limit is the same one Properties 3 and 5 use, and a hang still fails at it.
  }, 60_000);
});
