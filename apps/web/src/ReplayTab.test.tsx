import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { PLANTED_BUGS } from "@ghost-callers/haunted-bank/engine";
import type { RunReport } from "@ghost-callers/report";
import { SoundProvider } from "./audio/SoundContext.js";
import {
  ReplayTab,
  ThoughtPanel,
  VerdictCards,
  appendUploaded,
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

/** The outer markup of the first `<div>` with exactly this class, found by balancing nested divs; "" if absent. */
const divByClass = (html: string, className: string): string => {
  const start = html.indexOf(`<div class="${className}"`);
  if (start < 0) return "";
  const tag = /<div[\s>]|<\/div>/g;
  tag.lastIndex = start;
  let depth = 0;
  for (let match = tag.exec(html); match !== null; match = tag.exec(html)) {
    depth += match[0] === "</div>" ? -1 : 1;
    if (depth === 0) return html.slice(start, tag.lastIndex);
  }
  return "";
};

/**
 * The Upload_Picker: a label holding only the fixed text and the native file input
 * (attribute order free). Nothing else sits inside the label, so no file-derived text.
 */
const PICKER =
  /<label class="upload"><span class="upload__label">Load Your Own run\.json<\/span><input(?=[^>]*\stype="file")(?=[^>]*\saccept="\.json,application\/json")[^>]*><\/label>/g;

/** The Upload_Status live region, empty in a static render: no message, no file name, no file value. */
const EMPTY_STATUS = '<p class="upload__status" role="status" aria-live="polite"></p>';

describe("ReplayTab upload", () => {
  it("renders the labelled file picker and an empty polite status region inside the replay controls", () => {
    const html = render(libraryOf([MAMA_BROKEN, MAMA_BROKEN_2]));
    const controls = divByClass(html, "replay__controls");
    expect(controls).not.toBe("");
    expect(controls.match(PICKER)).toHaveLength(1);
    expect(controls).toContain(EMPTY_STATUS);
    expect(controls.match(/aria-live="polite"/g)).toHaveLength(1);
    // One picker on the page, and it is the one in the controls.
    expect(html.match(PICKER)).toHaveLength(1);
    expect(html.match(/Load Your Own run\.json/g)).toHaveLength(1);
    // A fresh page has no uploaded runs.
    expect(html).not.toContain("· uploaded");
  });

  it("shows the picker beside No runs loaded. when no runs are loaded", () => {
    const html = render(libraryOf([], "none"));
    expect(html).toContain("No runs loaded.");
    expect(html.match(PICKER)).toHaveLength(1);
    expect(html).toContain(EMPTY_STATUS);
    expect(html.indexOf("No runs loaded.")).toBeLessThan(html.search(PICKER));
    expect(html).not.toContain('aria-label="Brick phone"');
  });

  it("renders the player for one uploaded run even when the Run_Library source is none", () => {
    const { uploaded } = appendUploaded([], [], 1, BROKEN);
    const html = render(libraryOf(uploaded, "none"));
    expect(html).toContain('aria-label="Brick phone"');
    expect(html).toContain(">Play<");
    expect(html).not.toContain("No runs loaded.");
    expect(divByClass(html, "replay__controls").match(PICKER)).toHaveLength(1);
  });

  it("appends an upload after the caller's committed run, selects it and labels it · uploaded", () => {
    const first = appendUploaded([MAMA_BROKEN], [], 1, BROKEN);
    expect(first.uploaded).toEqual([{ key: "upload:1", source: "upload", report: BROKEN }]);
    expect(first.selection).toEqual({ mode: "broken", personaId: BROKEN.persona.id, runIndex: 1 });
    expect(selectedRun([MAMA_BROKEN, ...first.uploaded], first.selection)).toBe(first.uploaded[0]);

    // The static render opens on Broken and the first caller, which owns both runs.
    const html = render(libraryOf([MAMA_BROKEN, ...first.uploaded]));
    expect(html).toContain(">Run 1/2<");
    expect(html).toContain(">Run 2/2 · uploaded<");
    expect(html).not.toContain(">Run 2/2<");
  });

  it("appends a duplicate upload as a separate entry with the next key", () => {
    const first = appendUploaded([MAMA_BROKEN], [], 1, BROKEN);
    const second = appendUploaded([MAMA_BROKEN], first.uploaded, 2, BROKEN);
    expect(second.uploaded.map((run) => run.key)).toEqual(["upload:1", "upload:2"]);
    expect(second.uploaded[0]).toBe(first.uploaded[0]);
    expect(first.uploaded).toHaveLength(1);
    expect(second.selection).toEqual({ mode: "broken", personaId: BROKEN.persona.id, runIndex: 2 });

    const html = render(libraryOf([MAMA_BROKEN, ...second.uploaded]));
    expect(html).toContain(">Run 1/3<");
    expect(html).toContain(">Run 2/3 · uploaded<");
    expect(html).toContain(">Run 3/3 · uploaded<");
  });
});

describe("appendUploaded property", () => {
  type Mode = "broken" | "fixed";

  interface PersonaSpec {
    readonly id: string;
    readonly name: string;
    readonly phoneNumber: string;
  }

  interface RunSpec {
    readonly persona: PersonaSpec;
    readonly mode: Mode;
  }

  /** A phone number inside the Synthetic_Range, built from an integer and zero padding. */
  const syntheticPhoneArb = fc
    .integer({ min: 1, max: 99 })
    .map((n) => `+23480000000${String(n).padStart(2, "0")}`);

  const personaArb: fc.Arbitrary<PersonaSpec> = fc.record({
    id: fc.stringMatching(/^[a-z][a-z0-9-]{0,9}$/),
    name: fc.stringMatching(/^[A-Z][a-z]{1,8}$/),
    phoneNumber: syntheticPhoneArb,
  });

  const modeArb = fc.constantFrom<Mode>("broken", "fixed");

  /**
   * Small specs, built into runs inside the property so a counterexample prints no whole report.
   * Committed runs use 1 to 3 personas; the last generated persona never appears in committed,
   * so the upload (and earlier uploads) can name a caller that is already there or a new one.
   */
  const appendCaseArb = fc
    .uniqueArray(personaArb, { minLength: 2, maxLength: 4, selector: (p) => p.id })
    .chain((personas) => {
      const committedPersonaArb = fc.constantFrom(...personas.slice(0, -1));
      const anyPersonaArb = fc.constantFrom(...personas);
      return fc.record({
        committed: fc.array(
          fc.record({
            persona: committedPersonaArb,
            mode: modeArb,
            source: fc.constantFrom<"eval" | "fixture">("eval", "fixture"),
          }),
          { maxLength: 5 },
        ),
        earlier: fc.array(fc.record({ persona: anyPersonaArb, mode: modeArb }), { maxLength: 3 }),
        upload: fc.record({ persona: anyPersonaArb, mode: modeArb }),
        /** Counter headroom above earlier uploads + 1, so keys stay unique. */
        extra: fc.nat({ max: 5 }),
      });
    });

  const reportFor = ({ persona, mode }: RunSpec): RunReport =>
    asCaller(mode === "fixed" ? FIXED : BROKEN, persona.id, persona.name, persona.phoneNumber);

  const lastOf = (runs: readonly LoadedRun[]): LoadedRun => {
    const run = runs.at(-1);
    if (run === undefined) throw new Error("expected at least one run");
    return run;
  };

  // Feature: web-polish, Property 3: Append-and-select points at the new run without touching committed numbers
  // **Validates: Requirements 3.1, 3.2, 3.3, 3.6, 3.8, 4.4, 4.5**
  it("Property 3: appends one upload:<n> run after every earlier run, selects it, and leaves committed runs untouched", () => {
    const coverage = {
      presentInCommitted: 0,
      newPersona: 0,
      broken: 0,
      fixed: 0,
      earlierUploads: 0,
      laterRunIndex: 0,
    };
    fc.assert(
      fc.property(appendCaseArb, (spec) => {
        const committed: readonly LoadedRun[] = spec.committed.map((r, i) => ({
          key: `c${i}-${r.mode}`,
          source: r.source,
          report: reportFor(r),
        }));
        const earlier: readonly LoadedRun[] = spec.earlier.map((r, i) => ({
          key: `upload:${i + 1}`,
          source: "upload",
          report: reportFor(r),
        }));
        const report = reportFor(spec.upload);
        const mode = spec.upload.mode;
        const personaId = spec.upload.persona.id;
        const counter = earlier.length + 1 + spec.extra;

        const committedItems = [...committed];
        const committedJson = JSON.stringify(committed);
        const earlierItems = [...earlier];
        const earlierJson = JSON.stringify(earlier);
        const before = [...committed, ...earlier];
        // Position among this caller's runs in this mode, counted without runsFor.
        const expectedIndex = before.filter(
          (r) => r.report.target.mode === mode && r.report.persona.id === personaId,
        ).length;

        const first = appendUploaded(committed, earlier, counter, report);

        // A new list: the earlier uploads by reference, then exactly one new run keyed upload:<n>.
        expect(first.uploaded).not.toBe(earlier);
        expect(first.uploaded).not.toBe(committed);
        expect(first.uploaded).toHaveLength(earlier.length + 1);
        earlier.forEach((run, i) => expect(first.uploaded[i]).toBe(run));
        const added = lastOf(first.uploaded);
        expect(added).toEqual({ key: `upload:${counter}`, source: "upload", report });
        expect(added.report).toBe(report);

        // In committed ++ uploaded, the new run comes after every committed and earlier uploaded run.
        const merged = [...committed, ...first.uploaded];
        expect(merged.indexOf(added)).toBe(before.length);
        expect(merged.lastIndexOf(added)).toBe(merged.length - 1);

        // The selection resolves to the new run, with the report's mode and persona id and its index.
        expect(first.selection).toEqual({ mode, personaId, runIndex: expectedIndex });
        expect(selectedRun(merged, first.selection)).toBe(added);

        // The same report again with n + 1 appends a second, distinct entry and selects it.
        const second = appendUploaded(committed, first.uploaded, counter + 1, report);
        expect(second.uploaded).not.toBe(first.uploaded);
        expect(second.uploaded).toHaveLength(earlier.length + 2);
        first.uploaded.forEach((run, i) => expect(second.uploaded[i]).toBe(run));
        const again = lastOf(second.uploaded);
        expect(again).not.toBe(added);
        expect(again).toEqual({ key: `upload:${counter + 1}`, source: "upload", report });
        expect(new Set(second.uploaded.map((r) => r.key)).size).toBe(second.uploaded.length);
        const merged2 = [...committed, ...second.uploaded];
        expect(second.selection).toEqual({ mode, personaId, runIndex: expectedIndex + 1 });
        expect(selectedRun(merged2, second.selection)).toBe(again);
        expect(first.uploaded).toHaveLength(earlier.length + 1);

        // Committed runs and the input uploads are unchanged in reference and contents.
        expect(committed).toHaveLength(committedItems.length);
        committedItems.forEach((run, i) => expect(committed[i]).toBe(run));
        expect(JSON.stringify(committed)).toBe(committedJson);
        expect(earlier).toHaveLength(earlierItems.length);
        earlierItems.forEach((run, i) => expect(earlier[i]).toBe(run));
        expect(JSON.stringify(earlier)).toBe(earlierJson);

        if (committed.some((r) => r.report.persona.id === personaId)) coverage.presentInCommitted += 1;
        if (!before.some((r) => r.report.persona.id === personaId)) coverage.newPersona += 1;
        coverage[mode] += 1;
        if (earlier.length > 0) coverage.earlierUploads += 1;
        if (expectedIndex > 0) coverage.laterRunIndex += 1;
      }),
      { seed: 919, numRuns: 100 },
    );
    // Not vacuous: known and new callers, both modes, earlier uploads, and a run index above 0 all occurred.
    for (const [name, count] of Object.entries(coverage)) expect(count, name).toBeGreaterThan(0);
  });
});
