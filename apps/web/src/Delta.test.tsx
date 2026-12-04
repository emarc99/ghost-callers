import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DELTA_MISSING, ExorcismDelta, deltaView } from "./Delta.js";
import type { ExorcismDiff, ModeStats } from "./runs/stats.js";

// The committed eval numbers, with a different value in every field so a swap shows.
const BROKEN: ModeStats = {
  mode: "broken",
  serviceCode: "*919#",
  runs: 6,
  callers: 3,
  hauntings: 26,
  doubleDebits: 1,
  transfers: { cleared: 5, attempted: 6 },
  inconclusive: 0,
};

const FIXED: ModeStats = {
  mode: "fixed",
  serviceCode: "*919*9#",
  runs: 6,
  callers: 3,
  hauntings: 0,
  doubleDebits: 0,
  transfers: { cleared: 6, attempted: 6 },
  inconclusive: 0,
};

/** Visible text only: tags and the screen-reader-only spans removed. */
const visibleText = (html: string): string =>
  html
    .replace(/<span class="sr-only">[^<]*<\/span>/g, "")
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'");

describe("deltaView", () => {
  it("reads every number from the diff, broken then fixed", () => {
    expect(deltaView({ broken: BROKEN, fixed: FIXED })).toEqual({
      hauntings: { broken: "26", fixed: "0" },
      doubleDebits: { broken: "1", fixed: "0", plural: false },
      cleared: "6/6",
      brokenCode: "*919#",
      fixedCode: "*919*9#",
    });
  });

  it("uses the plural for any count but one", () => {
    expect(deltaView({ broken: { ...BROKEN, doubleDebits: 2 }, fixed: FIXED })?.doubleDebits?.plural).toBe(true);
    expect(deltaView({ broken: { ...BROKEN, doubleDebits: 0 }, fixed: FIXED })?.doubleDebits?.plural).toBe(true);
  });

  it("says not measured for an unmeasured side, and drops the pair when neither side measured", () => {
    expect(deltaView({ broken: BROKEN, fixed: { ...FIXED, doubleDebits: null } })?.doubleDebits).toEqual({
      broken: "1",
      fixed: "not measured",
      plural: false,
    });
    expect(
      deltaView({ broken: { ...BROKEN, doubleDebits: null }, fixed: { ...FIXED, doubleDebits: null } })?.doubleDebits,
    ).toBeNull();
  });

  it("marks a mode with no runs as missing, clears from the broken bank without fixed runs, and is null with neither", () => {
    const view = deltaView({ broken: BROKEN, fixed: null });
    expect(view?.hauntings).toEqual({ broken: "26", fixed: DELTA_MISSING });
    expect(view?.cleared).toBe("5/6");
    expect(view?.fixedCode).toBeNull();
    expect(deltaView({ broken: null, fixed: null })).toBeNull();
  });
});

describe("ExorcismDelta markup", () => {
  const render = (diff: ExorcismDiff): string => renderToStaticMarkup(<ExorcismDelta diff={diff} />);

  it("shows the label, a crimson-to-emerald 26 → 0 and one summary line, nothing else", () => {
    const html = render({ broken: BROKEN, fixed: FIXED });
    expect(html).toContain('<h2 class="eyebrow">Exorcism delta</h2>');
    expect(html).toContain(
      '<span class="delta__from">26</span><span class="delta__arrow" aria-hidden="true">→</span><span class="sr-only"> to </span><span class="delta__to">0</span>',
    );
    expect(html.match(/<p /g)).toHaveLength(2);
    expect(visibleText(html)).toBe("Exorcism delta26→01 double debit → 0 · 6/6 cleared");
  });

  it("reads aloud as proven hauntings from one count to the other", () => {
    const html = render({ broken: BROKEN, fixed: FIXED });
    expect(html).toContain('<span class="sr-only">Proven hauntings: </span>');
    expect(html).toContain('title="Proven hauntings, broken *919# to fixed *919*9#"');
  });

  it("says double debits not measured when neither bank measured them", () => {
    const html = render({ broken: { ...BROKEN, doubleDebits: null }, fixed: { ...FIXED, doubleDebits: null } });
    expect(visibleText(html)).toContain("double debits not measured · 6/6 cleared");
  });

  it("renders nothing without runs", () => {
    expect(render({ broken: null, fixed: null })).toBe("");
  });
});
