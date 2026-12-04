// Exorcism Diff markup: the Banner renders one Mode_Panel per Bank_Mode with committed
// runs, each labelled BROKEN or FIXED plus its own service code, with four Stat_Tiles
// taken from its Mode_Stats and a note line only when runs outnumber callers or a run
// was inconclusive. The source line, the `No runs loaded.` text and the skipped-files
// details stay (Requirements 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.9, 9.4, 10.6, 11.7).
//
// The ModeStats values are hand-built with a different number in every field, and a
// different service code per mode, so a field or panel swap changes what each tile reads.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Banner, NO_RUNS_TEXT } from "./Banner.js";
import type { BannerProps } from "./Banner.js";
import type { LoadIssue } from "./runs/load.js";
import type { ExorcismDiff, ModeStats } from "./runs/stats.js";

const BROKEN_STATS: ModeStats = {
  mode: "broken",
  serviceCode: "*919#",
  runs: 8,
  callers: 3,
  hauntings: 26,
  doubleDebits: 1,
  transfers: { cleared: 4, attempted: 7 },
  inconclusive: 2,
};

const FIXED_STATS: ModeStats = {
  mode: "fixed",
  serviceCode: "*919*9#",
  runs: 5,
  callers: 5,
  hauntings: 0,
  doubleDebits: null,
  transfers: { cleared: 9, attempted: 11 },
  inconclusive: 0,
};

const BOTH: ExorcismDiff = { broken: BROKEN_STATS, fixed: FIXED_STATS };
const RUN_COUNT = 13;

/** Committed repo paths and the loader's fixed reasons; nothing here is user data. */
const SKIPPED: readonly LoadIssue[] = [
  { key: "../../../../eval/runs/broken-musa-seed9.json", reason: "could not be loaded" },
  { key: "../../../haunted-bank/results/pbt-broken-mode.json", reason: "invalid PBT results" },
];

const render = (props: Partial<BannerProps> = {}): string =>
  renderToStaticMarkup(
    <Banner source="eval" runCount={RUN_COUNT} diff={BOTH} skipped={[]} {...props} />,
  );

interface Panel {
  readonly className: string;
  readonly ariaLabel: string;
  readonly label: string;
  readonly titleRest: string;
  /** [caption, value] per Stat_Tile, in order. */
  readonly tiles: readonly (readonly [string, string])[];
  readonly note: string | null;
}

const PANEL_RE = /<section class="(mode-panel[^"]*)" aria-label="([^"]*)">([\s\S]*?)<\/section>/g;
const TITLE_RE = /<h2 class="mode-panel__title"><span class="mode-panel__label">([^<]*)<\/span>([^<]*)<\/h2>/;
const TILE_RE =
  /<div class="stat-tile"><dt class="stat-tile__caption">([^<]*)<\/dt><dd class="stat-tile__value">([^<]*)<\/dd><\/div>/g;
const NOTE_RE = /<p class="mode-panel__note">([^<]*)<\/p>/g;

/** Every mode-panel section in document order, with its title, tiles and note pulled apart. */
function panelsOf(markup: string): Panel[] {
  return [...markup.matchAll(PANEL_RE)].map((match) => {
    const body = match[3] ?? "";
    const title = TITLE_RE.exec(body);
    const notes = [...body.matchAll(NOTE_RE)].map((m) => m[1] ?? "");
    expect(notes.length).toBeLessThanOrEqual(1);
    return {
      className: match[1] ?? "",
      ariaLabel: match[2] ?? "",
      label: title?.[1] ?? "",
      titleRest: title?.[2] ?? "",
      tiles: [...body.matchAll(TILE_RE)].map((m) => [m[1] ?? "", m[2] ?? ""] as const),
      note: notes[0] ?? null,
    };
  });
}

const onlyPanel = (markup: string): Panel => {
  const panels = panelsOf(markup);
  expect(panels).toHaveLength(1);
  const [panel] = panels;
  if (panel === undefined) throw new Error("no mode-panel rendered");
  return panel;
};

const BROKEN_TILES = [
  ["callers", "3"],
  ["proven hauntings", "26"],
  ["double debits", "1"],
  ["transfers", "4/7"],
] as const;

const FIXED_TILES = [
  ["callers", "5"],
  ["proven hauntings", "0"],
  ["double debits", "not measured"],
  ["transfers", "9/11"],
] as const;

describe("Banner scorecard with both modes", () => {
  const markup = render();
  const panels = panelsOf(markup);

  it("wraps everything in the Exorcism Diff section", () => {
    expect(markup.startsWith('<section class="banner" aria-label="Exorcism Diff">')).toBe(true);
    expect(markup.endsWith("</section>")).toBe(true);
  });

  it("renders a Broken then a Fixed Mode_Panel inside the scorecard", () => {
    expect(panels).toHaveLength(2);
    const scorecard = markup.indexOf('<div class="scorecard">');
    expect(scorecard).toBeGreaterThan(-1);
    const brokenAt = markup.indexOf('<section class="mode-panel mode-panel--broken"');
    const fixedAt = markup.indexOf('<section class="mode-panel mode-panel--fixed"');
    expect(scorecard).toBeLessThan(brokenAt);
    expect(brokenAt).toBeLessThan(fixedAt);
  });

  it("labels each panel BROKEN or FIXED followed by its own service code, with the matching tone class", () => {
    expect(panels.map((p) => [p.className, p.ariaLabel, p.label, p.titleRest])).toEqual([
      ["mode-panel mode-panel--broken", "BROKEN *919#", "BROKEN", " *919#"],
      ["mode-panel mode-panel--fixed", "FIXED *919*9#", "FIXED", " *919*9#"],
    ]);
    expect(markup).toContain('<span class="mode-panel__label">BROKEN</span> *919#</h2>');
    expect(markup).toContain('<span class="mode-panel__label">FIXED</span> *919*9#</h2>');
  });

  it("shows the four Stat_Tiles of each panel from that panel's Mode_Stats, each value next to its caption", () => {
    expect(panels[0]?.tiles).toEqual(BROKEN_TILES);
    expect(panels[1]?.tiles).toEqual(FIXED_TILES);
  });

  it("shows the note line only on the panel whose runs outnumber callers or that has inconclusive runs", () => {
    expect(panels[0]?.note).toBe("8 runs · 2 inconclusive");
    expect(panels[1]?.note).toBeNull();
  });

  it("keeps the source line after the scorecard", () => {
    expect(markup).toContain(
      `</section></div><p class="banner__source">Numbers from ${RUN_COUNT} committed eval runs.</p></section>`,
    );
  });

  it("renders no skipped-files details when nothing was skipped", () => {
    expect(markup).not.toContain("<details");
  });
});

describe("Banner scorecard with one mode", () => {
  it("renders only the Broken panel when the fixed mode is null", () => {
    const panel = onlyPanel(render({ diff: { broken: BROKEN_STATS, fixed: null } }));
    expect([panel.className, panel.label, panel.titleRest]).toEqual(["mode-panel mode-panel--broken", "BROKEN", " *919#"]);
    expect(panel.tiles).toEqual(BROKEN_TILES);
  });

  it("renders only the Fixed panel when the broken mode is null", () => {
    const panel = onlyPanel(render({ diff: { broken: null, fixed: FIXED_STATS } }));
    expect([panel.className, panel.label, panel.titleRest]).toEqual(["mode-panel mode-panel--fixed", "FIXED", " *919*9#"]);
    expect(panel.tiles).toEqual(FIXED_TILES);
  });
});

describe("Mode_Panel note line", () => {
  const noteFor = (overrides: Partial<ModeStats>): string | null =>
    onlyPanel(render({ diff: { broken: { ...BROKEN_STATS, ...overrides }, fixed: null } })).note;

  it("shows the run count alone when runs outnumber callers and nothing was inconclusive", () => {
    expect(noteFor({ runs: 8, callers: 3, inconclusive: 0 })).toBe("8 runs");
  });

  it("shows the inconclusive count alone when runs equal callers", () => {
    expect(noteFor({ runs: 3, callers: 3, inconclusive: 2 })).toBe("2 inconclusive");
  });

  it("joins both with a middle dot", () => {
    expect(noteFor({ runs: 8, callers: 3, inconclusive: 2 })).toBe("8 runs · 2 inconclusive");
  });

  it("is absent when runs equal callers and nothing was inconclusive", () => {
    const markup = render({ diff: { broken: { ...BROKEN_STATS, runs: 3, inconclusive: 0 }, fixed: null } });
    expect(markup).not.toContain("mode-panel__note");
  });
});

describe("Banner source line", () => {
  it("names the bundled sample runs for source fixture", () => {
    expect(render({ source: "fixture" })).toContain(
      `<p class="banner__source">Numbers from ${RUN_COUNT} bundled sample runs (synthetic). Committed eval runs replace them automatically.</p>`,
    );
  });

  it("shows only No runs loaded. for source none, with no scorecard", () => {
    const markup = render({ source: "none", runCount: 0, diff: { broken: null, fixed: null } });
    expect(NO_RUNS_TEXT).toBe("No runs loaded.");
    expect(markup).toBe(
      '<section class="banner" aria-label="Exorcism Diff"><p class="banner__source">No runs loaded.</p></section>',
    );
  });
});

describe("Banner skipped-files details", () => {
  const itemsOf = (markup: string): string[] =>
    [...markup.matchAll(/<li><code>([^<]*)<\/code>: ([^<]*)<\/li>/g)].map((m) => `${m[1] ?? ""}|${m[2] ?? ""}`);

  it("lists each skipped file with its key and reason under a counted summary", () => {
    const markup = render({ skipped: SKIPPED });
    expect(markup).toContain('<details class="banner__skipped"><summary>2 files were skipped</summary><ul>');
    expect(itemsOf(markup)).toEqual(SKIPPED.map((issue) => `${issue.key}|${issue.reason}`));
  });

  it("uses the singular summary for one skipped file", () => {
    const [first] = SKIPPED;
    if (first === undefined) throw new Error("no skipped fixture");
    expect(render({ skipped: [first] })).toContain("<summary>1 file was skipped</summary>");
  });

  it("still lists skipped files for source none", () => {
    const markup = render({ source: "none", runCount: 0, diff: { broken: null, fixed: null }, skipped: SKIPPED });
    expect(markup).toContain("<summary>2 files were skipped</summary>");
    expect(itemsOf(markup)).toHaveLength(2);
    expect(markup).not.toContain("mode-panel");
  });
});
