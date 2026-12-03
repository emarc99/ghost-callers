import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PLANTED_BUGS } from "@ghost-callers/haunted-bank/engine";
import type { RunReport } from "@ghost-callers/report";
import { SoundProvider } from "./audio/SoundContext.js";
import {
  ReplayTab,
  ThoughtPanel,
  VerdictCards,
  callerOptions,
  initialSelection,
  resolveSelection,
  selectCaller,
  selectMode,
  selectRun,
  selectedRun,
} from "./ReplayTab.js";
import type { LoadedRun, RunLibrary } from "./runs/load.js";
import { pbtMatrix } from "./runs/stats.js";

const readReport = (name: string): RunReport =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./runs/fixtures/${name}`, import.meta.url)), "utf8")) as RunReport;

const BROKEN = readReport("broken-mama-ngozi.json");
const FIXED = readReport("fixed-mama-ngozi.json");

const loaded = (key: string, report: RunReport): LoadedRun => ({ key, source: "fixture", report });

/** The same run recorded for another synthetic caller. */
const asCaller = (report: RunReport, id: string, name: string, phoneNumber: string): RunReport => ({
  ...report,
  persona: { ...report.persona, id, name, phoneNumber },
});

const MAMA_BROKEN = loaded("a-broken", BROKEN);
const MAMA_BROKEN_2 = loaded("b-broken", BROKEN);
const MAMA_FIXED = loaded("c-fixed", FIXED);
const MUSA_BROKEN = loaded("d-broken", asCaller(BROKEN, "musa", "Musa", "+2348000000002"));
const ZED_FIXED = loaded("e-fixed", asCaller(FIXED, "aaa", "Zed", "+2348000000003"));

const RUNS = [MAMA_BROKEN, MAMA_BROKEN_2, MAMA_FIXED, MUSA_BROKEN, ZED_FIXED] as const;

describe("callerOptions", () => {
  it("lists the distinct personas of the mode ordered by phone number then id, labelled with the stored name", () => {
    const options = callerOptions(RUNS, "broken");
    expect(options.map((o) => [o.personaId, o.name, o.runCount])).toEqual([
      [BROKEN.persona.id, BROKEN.persona.name, 2],
      ["musa", "Musa", 1],
    ]);
    // Same phone number: the persona id breaks the tie.
    const tie = [
      loaded("x", asCaller(BROKEN, "zz", "Zz", "+2348000000009")),
      loaded("y", asCaller(BROKEN, "aa", "Aa", "+2348000000009")),
    ];
    expect(callerOptions(tie, "broken").map((o) => o.personaId)).toEqual(["aa", "zz"]);
  });

  it("returns nothing for a mode with no runs", () => {
    expect(callerOptions([MAMA_BROKEN], "fixed")).toEqual([]);
  });
});

describe("selection", () => {
  it("opens on Broken, the first caller and run 0", () => {
    expect(initialSelection(RUNS)).toEqual({ mode: "broken", personaId: BROKEN.persona.id, runIndex: 0 });
  });

  it("keeps the caller when switching mode if it has a run there, else picks the first", () => {
    const mama = initialSelection(RUNS);
    expect(selectMode(RUNS, mama, "fixed").personaId).toBe(BROKEN.persona.id);
    const musa = selectCaller(RUNS, mama, "musa");
    expect(musa.personaId).toBe("musa");
    // Musa has no fixed run; the fixed list starts with the lowest phone number.
    expect(selectMode(RUNS, musa, "fixed").personaId).toBe(BROKEN.persona.id);
  });

  it("selects a run by index, clamped to the caller's runs, and resolves it", () => {
    const mama = initialSelection(RUNS);
    const second = selectRun(RUNS, mama, 1);
    expect(selectedRun(RUNS, second)).toBe(MAMA_BROKEN_2);
    expect(selectRun(RUNS, mama, 9).runIndex).toBe(1);
    expect(selectRun(RUNS, mama, -3).runIndex).toBe(0);
    expect(selectCaller(RUNS, second, "musa").runIndex).toBe(0);
  });

  it("has no caller and no run for a library without runs in the mode", () => {
    const selection = resolveSelection([MAMA_BROKEN], { mode: "fixed", personaId: "x", runIndex: 4 });
    expect(selection).toEqual({ mode: "fixed", personaId: null, runIndex: 0 });
    expect(selectedRun([MAMA_BROKEN], selection)).toBeNull();
  });
});

const libraryOf = (runs: readonly LoadedRun[], source: RunLibrary["source"] = "fixture"): RunLibrary => ({
  source,
  runs,
  skipped: [],
  pbt: null,
});

const MATRIX = pbtMatrix(null, PLANTED_BUGS, []);

const render = (library: RunLibrary): string =>
  renderToStaticMarkup(
    <SoundProvider>
      <ReplayTab library={library} matrix={MATRIX} />
    </SoundProvider>,
  );

describe("ReplayTab markup", () => {
  it("shows No runs loaded. when the Run_Source is none", () => {
    expect(render(libraryOf([], "none"))).toContain("No runs loaded.");
  });

  it("opens on Broken with the controls, no Run selector for a single run, and an idle phone", () => {
    const html = render(libraryOf([MAMA_BROKEN, MAMA_FIXED]));
    expect(html).toContain('aria-pressed="true">Broken');
    expect(html).toContain('aria-pressed="false">Fixed');
    expect(html).toContain(BROKEN.persona.name);
    expect(html).toContain(">Play<");
    expect(html).toContain(">Step<");
    expect(html).toContain(">1x<");
    expect(html).toContain(">2x<");
    expect(html).not.toContain("Run 1/");
    expect(html).toContain("No thoughts yet.");
    expect(html).not.toContain("tombstone--rise");
  });

  it("renders the PBT vs. Ghost Callers matrix below the report cards, inside the Replay tab", () => {
    const html = render(libraryOf([MAMA_BROKEN, MAMA_FIXED]));
    expect(html.match(/PBT vs\. Ghost Callers/g)).toHaveLength(1);
    expect(html.indexOf("PBT vs. Ghost Callers")).toBeGreaterThan(html.lastIndexOf("Unproven whispers"));
    // Banner and phone stay above the fold: the matrix comes after the phone.
    expect(html.indexOf("PBT vs. Ghost Callers")).toBeGreaterThan(html.indexOf("Caller thoughts"));
  });

  it("does not render the matrix above the tabs: App passes it to ReplayTab and never renders PbtMatrix itself", () => {
    const app = readFileSync(fileURLToPath(new URL("./App.tsx", import.meta.url)), "utf8");
    expect(app).not.toContain("<PbtMatrix");
    expect(app).not.toContain("PbtMatrix.js");
    expect(app).toContain("matrix={matrix}");
  });

  it("keeps the matrix visible when no runs are loaded", () => {
    expect(render(libraryOf([], "none"))).toContain("PBT vs. Ghost Callers");
  });

  it("offers the Run i/n selector when the caller has more than one run in the mode", () => {
    const html = render(libraryOf([MAMA_BROKEN, MAMA_BROKEN_2]));
    expect(html).toContain("Run 1/2");
    expect(html).toContain("Run 2/2");
  });
});

describe("ThoughtPanel", () => {
  it("renders one line per thought with the keys and the language tag", () => {
    const html = renderToStaticMarkup(
      <ThoughtPanel
        lang="pcm"
        thoughts={[
          { stepIndex: 0, keys: "*919#", text: "Make I see." },
          { stepIndex: -1, keys: "hang up", text: "Enough." },
        ]}
      />,
    );
    expect(html).toContain("*919#");
    expect(html).toContain('lang="pcm"');
    expect(html).toContain("hang up");
    expect(html.match(/thoughts__line/g)).toHaveLength(2);
  });
});

describe("ReplayTab report cards", () => {
  it("lists hauntings first, then whispers, each under a heading with its count, in Verdict order", () => {
    const html = render(libraryOf([MAMA_BROKEN]));
    const hauntings = BROKEN.verdicts.filter((v) => v.verdict === "haunting");
    const whispers = BROKEN.verdicts.filter((v) => v.verdict === "whisper");
    expect(html).toContain(`Proven hauntings (${hauntings.length})`);
    expect(html).toContain(`Unproven whispers (${whispers.length})`);
    expect(html.indexOf("Proven hauntings (")).toBeLessThan(html.indexOf("Unproven whispers ("));
    expect(html.match(/card--haunting/g)).toHaveLength(hauntings.length);
    expect(html.match(/card--whisper/g)).toHaveLength(whispers.length);
    expect(html.lastIndexOf("card--haunting")).toBeLessThan(html.indexOf("card--whisper"));
    expect(html).not.toContain("The caller made no complaints.");
    let at = -1;
    for (const haunting of hauntings) {
      const next = html.indexOf(haunting.complaint.text, at + 1);
      expect(next).toBeGreaterThan(at);
      at = next;
    }
  });

  it("shows the whisper the fixed run recorded and no haunting card", () => {
    const html = renderToStaticMarkup(
      <SoundProvider>
        <VerdictCards report={FIXED} />
      </SoundProvider>,
    );
    expect(html).toContain("Proven hauntings (0)");
    expect(html).toContain("Unproven whispers (1)");
    expect(html).not.toContain("card--haunting");
    expect(html).toContain("Set aside:");
  });

  it("shows The caller made no complaints. when the run has no Verdicts", () => {
    const quiet = loaded("q-broken", { ...BROKEN, verdicts: [], hauntings: 0, whispers: 0 });
    const html = render(libraryOf([quiet]));
    expect(html).toContain("The caller made no complaints.");
    expect(html).not.toContain("Proven hauntings");
    expect(html).not.toContain("Unproven whispers");
  });

  it("shows the ending card only on the last Beat, so not before Play", () => {
    const html = render(libraryOf([MAMA_BROKEN]));
    expect(html).not.toContain("tombstone--rise");
  });
});
