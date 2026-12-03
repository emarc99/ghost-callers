import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Haunting, Whisper } from "@ghost-callers/guard";
import { formatBugReceiptMarkdown } from "@ghost-callers/report";
import type { Ending, RunReport } from "@ghost-callers/report";
import { SoundProvider } from "../audio/SoundContext.js";
import { EndingCard, HauntingCard, WhisperCard, copyBugReceipt } from "./ReportCards.js";
import type { ClipboardLike } from "./ReportCards.js";
import { pinRunArb } from "../testing/arbitraries.js";

const readReport = (name: string): RunReport =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`../runs/fixtures/${name}`, import.meta.url)), "utf8")) as RunReport;

const BROKEN = readReport("broken-mama-ngozi.json");
const FIXED = readReport("fixed-mama-ngozi.json");

const hauntingsOf = (report: RunReport): Haunting[] =>
  report.verdicts.filter((v): v is Haunting => v.verdict === "haunting");
const whispersOf = (report: RunReport): Whisper[] =>
  report.verdicts.filter((v): v is Whisper => v.verdict === "whisper");

/** React escapes text in markup; compare against the same escaping. */
const escapeHtml = (text: string): string =>
  text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#x27;");

const countOf = (markup: string, needle: string): number => markup.split(needle).length - 1;

const renderHaunting = (report: RunReport, haunting: Haunting): string =>
  renderToStaticMarkup(
    <SoundProvider>
      <HauntingCard haunting={haunting} trace={report.trace} clipboard={undefined} />
    </SoundProvider>,
  );

const renderWhisper = (report: RunReport, whisper: Whisper): string =>
  renderToStaticMarkup(<WhisperCard whisper={whisper} pin={report.trace.goal.facts["pin"]} />);

const renderEnding = (report: RunReport, ending: Ending = report.ending): string =>
  renderToStaticMarkup(
    <EndingCard ending={ending} personaName={report.persona.name} pin={report.trace.goal.facts["pin"]} />,
  );

// Feature: brick-phone-ui, Property 11: Cards show receipts and reasons
// **Validates: Requirements 9.2, 9.4, 9.5, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 18.2**
describe("cards for the broken fixture", () => {
  it("has hauntings and whispers to render", () => {
    expect(hauntingsOf(BROKEN).length).toBeGreaterThan(0);
    expect(whispersOf(BROKEN).length).toBeGreaterThan(0);
  });

  it("HauntingCard lists `<id> <kind>: <summary>` for every attached item and a Copy Bug Receipt button", () => {
    for (const haunting of hauntingsOf(BROKEN)) {
      const markup = renderHaunting(BROKEN, haunting);
      expect(markup).toContain("card--haunting");
      expect(markup).toContain("Copy Bug Receipt");
      expect(haunting.evidence.length).toBeGreaterThan(0);
      for (const item of haunting.evidence) {
        expect(markup).toContain(escapeHtml(`${item.id} ${item.kind}: ${item.summary}`));
      }
      const first = haunting.evidence[0];
      expect(markup).toContain(`Proven haunting · ${first?.kind}`);
      expect(markup).toContain(escapeHtml(haunting.complaint.text));
    }
  });

  it("WhisperCard has card--whisper, its claimed line and `Set aside: <reason>`", () => {
    for (const whisper of whispersOf(BROKEN)) {
      const markup = renderWhisper(BROKEN, whisper);
      expect(markup).toContain("card--whisper");
      expect(markup).toContain("Unproven whisper");
      expect(markup).toContain(escapeHtml(`claimed: ${whisper.complaint.kind ?? "no kind"}`));
      expect(markup).toContain(escapeHtml(`Set aside: ${whisper.reason}`));
    }
    const kinds = whispersOf(BROKEN).map((w) => w.complaint.kind);
    expect(kinds).toContain(null);
  });

  it("renders one card per Verdict", () => {
    const markup = BROKEN.verdicts
      .map((v) =>
        v.verdict === "haunting" ? renderHaunting(BROKEN, v) : renderWhisper(BROKEN, v),
      )
      .join("");
    expect(countOf(markup, "<article ")).toBe(BROKEN.verdicts.length);
    expect(countOf(markup, "card--haunting")).toBe(BROKEN.hauntings);
    expect(countOf(markup, "card--whisper")).toBe(BROKEN.whispers);
    expect(BROKEN.hauntings + BROKEN.whispers).toBe(BROKEN.verdicts.length);
  });
});

describe("EndingCard", () => {
  it("renders the broken fixture's Epitaph on a rising tombstone", () => {
    expect(BROKEN.ending.kind).toBe("tombstone");
    const markup = renderEnding(BROKEN);
    expect(markup).toContain("tombstone--rise");
    if (BROKEN.ending.kind === "tombstone") expect(markup).toContain(escapeHtml(BROKEN.ending.epitaph));
  });

  it("renders the fixed fixture's stamp and rest line", () => {
    expect(FIXED.ending.kind).toBe("exorcised");
    const markup = renderEnding(FIXED);
    if (FIXED.ending.kind === "exorcised") {
      expect(markup).toContain(escapeHtml(FIXED.ending.stamp));
      expect(markup).toContain(escapeHtml(FIXED.ending.restLine));
    }
  });

  it("renders the inconclusive line", () => {
    const markup = renderEnding(BROKEN, { kind: "inconclusive", line: "This run was inconclusive. No verdict." });
    expect(markup).toContain("This run was inconclusive. No verdict.");
    expect(markup).toContain("card--neutral");
  });
});

describe("copyBugReceipt", () => {
  const haunting = hauntingsOf(BROKEN)[0];
  if (haunting === undefined) throw new Error("the broken fixture has no haunting");
  const expected = formatBugReceiptMarkdown(haunting, BROKEN.trace);

  it("writes exactly the Bug_Receipt Markdown to the clipboard once", async () => {
    const written: string[] = [];
    const clipboard: ClipboardLike = {
      writeText: (text) => {
        written.push(text);
        return Promise.resolve();
      },
    };
    const result = await copyBugReceipt(haunting, BROKEN.trace, clipboard);
    expect(result).toEqual({ status: "copied" });
    expect(written).toEqual([expected]);
  });

  it("gives `unavailable` with the Markdown when there is no clipboard", async () => {
    expect(await copyBugReceipt(haunting, BROKEN.trace, undefined)).toEqual({
      status: "unavailable",
      markdown: expected,
    });
  });

  it("gives `failed` with the Markdown when the write rejects", async () => {
    const clipboard: ClipboardLike = { writeText: () => Promise.reject(new Error("denied")) };
    expect(await copyBugReceipt(haunting, BROKEN.trace, clipboard)).toEqual({
      status: "failed",
      markdown: expected,
    });
  });

  it("gives `failed` when the write throws synchronously", async () => {
    const clipboard: ClipboardLike = {
      writeText: () => {
        throw new Error("blocked");
      },
    };
    expect(await copyBugReceipt(haunting, BROKEN.trace, clipboard)).toEqual({
      status: "failed",
      markdown: expected,
    });
  });
});

/** True when `text` holds `pin` with no ASCII digit directly before or after it. */
const holdsStandalonePin = (text: string, pin: string): boolean =>
  new RegExp(`(?<![0-9])${pin}(?![0-9])`).test(text);

// Feature: brick-phone-ui, Property 4: The PIN never reaches the screen, the thought panel or a card
// **Validates: Requirements 16.1**
describe("Property 4: the PIN never reaches a card (card half)", () => {
  it("holds no standalone PIN in the markup of any HauntingCard, WhisperCard or EndingCard", () => {
    fc.assert(
      fc.property(pinRunArb, (report) => {
        const pin = report.trace.goal.facts["pin"];
        expect(pin).toMatch(/^[0-9]{4}$/);
        if (pin === undefined) return;

        // The generator put the PIN in every complaint text, summary and reason, so the check is not vacuous.
        expect(report.verdicts.length).toBeGreaterThan(0);
        for (const verdict of report.verdicts) {
          expect(holdsStandalonePin(verdict.complaint.text, pin)).toBe(true);
        }

        for (const verdict of report.verdicts) {
          const markup =
            verdict.verdict === "haunting" ? renderHaunting(report, verdict) : renderWhisper(report, verdict);
          expect(holdsStandalonePin(markup, pin)).toBe(false);
        }

        // Ending texts that carry the PIN must be masked as well.
        const withPin = (text: string): string => `${text} ${pin} end`;
        const endings: readonly Ending[] = [
          report.ending,
          { kind: "tombstone", epitaph: withPin("Here lies a caller who typed") },
          { kind: "exorcised", stamp: withPin("LINE EXORCISED"), restLine: withPin("This caller rests in peace.") },
          { kind: "inconclusive", line: withPin("This run was inconclusive.") },
        ];
        for (const ending of endings) {
          expect(holdsStandalonePin(renderEnding(report, ending), pin)).toBe(false);
        }
      }),
      { seed: 919, numRuns: 100 },
    );
  });
});
