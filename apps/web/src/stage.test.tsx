// Harmattan Eclipse layout of the Replay tab. Above the deck, the gallery stage holds only the
// headline, the ending callout once the call ends, and one hero band (the delta slot beside
// the run's EVP Spectrum), with the toast slot and the phone on the right. Then the bolted
// deck (Beat-Tuner, bank mode, caller network presets, transport, upload). Below the deck,
// the dossier (caller thoughts beside the scorecard slot), the verdicts ledger and the
// matrix. Static markup only, so no timer runs and the toast slot stays empty.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { PLANTED_BUGS } from "@ghost-callers/haunted-bank/engine";
import type { RunReport } from "@ghost-callers/report";
import { SoundProvider } from "./audio/SoundContext.js";
import { UI_CONFIG } from "./config.js";
import { DialTab } from "./dial/DialTab.js";
import { EvpSpectrum, ReplayTab, Tuner, evpCaption, networkLabel, toastKeyFor } from "./ReplayTab.js";
import { runEvp } from "./replay/evp.js";
import { buildTimeline } from "./replay/timeline.js";
import type { LoadedRun, RunLibrary } from "./runs/load.js";
import { pbtMatrix } from "./runs/stats.js";

const readReport = (name: string): RunReport =>
  JSON.parse(readFileSync(fileURLToPath(new URL(`./runs/fixtures/${name}`, import.meta.url)), "utf8")) as RunReport;

const BROKEN = readReport("broken-mama-ngozi.json");
const FIXED = readReport("fixed-mama-ngozi.json");
const MATRIX = pbtMatrix(null, PLANTED_BUGS, []);

const loaded = (key: string, report: RunReport): LoadedRun => ({ key, source: "fixture", report });
const libraryOf = (runs: readonly LoadedRun[], source: RunLibrary["source"] = "fixture"): RunLibrary => ({
  source,
  runs,
  skipped: [],
  pbt: null,
});

const asCaller = (report: RunReport, id: string, name: string, phoneNumber: string, network: string): RunReport => ({
  ...report,
  persona: { ...report.persona, id, name, phoneNumber },
  phoneConfig: { ...report.phoneConfig, network: { ...report.phoneConfig.network, name: network } },
});

const render = (runs: readonly LoadedRun[], source: RunLibrary["source"] = "fixture"): string =>
  renderToStaticMarkup(
    <SoundProvider>
      <ReplayTab
        library={libraryOf(runs, source)}
        matrix={MATRIX}
        delta={<p className="probe">DELTA-PROBE</p>}
        scorecard={<p className="probe">SCORECARD-PROBE</p>}
      />
    </SoundProvider>,
  );

const at = (html: string, needle: string): number => {
  const index = html.indexOf(needle);
  if (index < 0) throw new Error(`missing: ${needle}`);
  return index;
};

const inOrder = (html: string, needles: readonly string[]): void => {
  const order = needles.map((needle) => at(html, needle));
  expect([...order].sort((a, b) => a - b)).toEqual(order);
};

describe("networkLabel", () => {
  it("reads a network profile name with spaces", () => {
    expect(networkLabel("2G-Weak")).toBe("2G Weak");
    expect(networkLabel("2G-Rural")).toBe("2G Rural");
    expect(networkLabel("3G-Urban")).toBe("3G Urban");
  });
});

describe("toastKeyFor", () => {
  const thought = { stepIndex: 3, keys: "2", text: "Make I see." };
  it("names the run and the step of the newest thought, only once the replay has started", () => {
    expect(toastKeyFor("run-a", thought, 6)).toBe("run-a|3");
    expect(toastKeyFor("run-a", thought, -1)).toBeNull();
    expect(toastKeyFor("run-a", null, 6)).toBeNull();
    expect(toastKeyFor(null, thought, 6)).toBeNull();
    expect(toastKeyFor("run-b", thought, 6)).not.toBe(toastKeyFor("run-a", thought, 6));
  });
});

describe("Replay stage, above the deck", () => {
  const html = render([loaded("a-broken", BROKEN), loaded("b-fixed", FIXED)]);
  const stage = html.slice(at(html, '<div class="stage">'), at(html, '<div class="replay__controls"'));
  const editorial = stage.slice(at(stage, 'class="stage__editorial"'), at(stage, 'class="stage__studio"'));

  it("opens with the headline and the one-line subtitle, and no eyebrow", () => {
    expect(stage).toContain('<h2 class="stage__headline">No receipt, no haunting.</h2>');
    expect(stage).toContain(
      `AI callers on simulated feature phones dial ${UI_CONFIG.serviceCode} USSD banking. Ghosts testify; deterministic code keeps the receipts.`,
    );
    expect(html).not.toContain("eyebrow--live");
    expect(html).not.toContain("Ghost Replay ·");
  });

  it("holds one hero band: the delta slot beside the EVP Spectrum, after the headline", () => {
    inOrder(editorial, ["stage__headline", '<div class="telemetry">', "DELTA-PROBE", 'aria-label="EVP spectrum"']);
    expect(editorial.match(/class="telemetry"/g)).toHaveLength(1);
  });

  it("keeps the scorecard and the caller thoughts out of the stage", () => {
    expect(stage).not.toContain("SCORECARD-PROBE");
    expect(stage).not.toContain("Caller thoughts");
    expect(stage).not.toContain("mode-panel");
  });

  it("has no ending placeholder: nothing between the headline and the band before the last Beat", () => {
    expect(html).not.toContain("ending-slot");
    expect(html).not.toContain("The verdict lands");
    expect(stage).not.toContain('class="card ');
  });

  it("puts the toast slot above the phone on the right, and draws the GSM contours as decoration only", () => {
    inOrder(stage, ['class="stage__editorial"', 'class="stage__studio"', "toast-slot", 'aria-label="Brick phone"']);
    expect(stage).toContain('<div class="toast-slot" aria-hidden="true"></div>');
    expect(stage).not.toContain('class="toast ');
    expect(stage).toMatch(/<svg class="contours" viewBox="[^"]+" aria-hidden="true" focusable="false">/);
  });

  it("shows every EVP bar of the broken run before Play, with the formula only in the tooltip and hidden text", () => {
    const evp = runEvp(BROKEN, UI_CONFIG.evp.bands);
    const caption = evpCaption(evp);
    expect(stage).toContain(`<section class="evp evp--haunted" aria-label="EVP spectrum" title="${caption}">`);
    expect(stage).toContain(`<p class="sr-only">${caption}</p>`);
    expect(stage.match(/class="evp__bar[ "]/g)).toHaveLength(UI_CONFIG.evp.bands);
    const silent = evp.bands.filter((band) => band.signal === 0).length;
    expect(stage.match(/evp__bar--silent/g) ?? []).toHaveLength(silent);
    expect(stage).not.toContain("evp__bar--live");
    expect(stage).not.toContain("evp__caption");
  });
});

describe("EvpSpectrum", () => {
  it("is calm and flat at 0.0 for a fixed run with no proven haunting", () => {
    const fixed = renderToStaticMarkup(
      <EvpSpectrum evp={runEvp(FIXED, UI_CONFIG.evp.bands)} playheadStep={-1} playing={false} />,
    );
    expect(fixed).toMatch(/<section class="evp evp--calm" aria-label="EVP spectrum" title="No proven receipts/);
    expect(fixed).toContain('<p class="evp__readout">0.0</p>');
    expect(fixed.match(/--evp-level:0\.000/g)).toHaveLength(UI_CONFIG.evp.bands);
  });

  it("draws the reply-stress weight as an amber share of each loud bar", () => {
    const evp = runEvp(BROKEN, UI_CONFIG.evp.bands);
    const html = renderToStaticMarkup(<EvpSpectrum evp={evp} playheadStep={-1} playing={false} />);
    for (const band of evp.bands.filter((b) => b.signal > 0)) {
      const split = `${((band.receipts / band.signal) * 100).toFixed(1)}%`;
      expect(html).toContain(`--evp-level:${band.level.toFixed(3)};--evp-split:${split}`);
    }
    expect(evp.bands.some((band) => band.strain > 0)).toBe(true);
  });

  it("makes the band under the playhead breathe only while playing", () => {
    const evp = runEvp(BROKEN, UI_CONFIG.evp.bands);
    const step = BROKEN.trace.steps.length - 1;
    const paused = renderToStaticMarkup(<EvpSpectrum evp={evp} playheadStep={step} playing={false} />);
    expect(paused).not.toContain("evp__bar--live");
    const live = evp.bands.filter((band) => band.signal > 0 && band.firstStep <= step && step <= band.lastStep).length;
    expect(live).toBeGreaterThan(0);
    const playing = renderToStaticMarkup(<EvpSpectrum evp={evp} playheadStep={step} playing />);
    expect(playing.match(/evp__bar--live/g) ?? []).toHaveLength(live);
  });
});

describe("Replay deck", () => {
  const runs = [
    loaded("a-broken", BROKEN),
    loaded("b-fixed", FIXED),
    loaded("c-broken", asCaller(BROKEN, "musa", "Musa", "+2348000000002", "2G-Rural")),
    loaded("d-broken", asCaller(BROKEN, "chidi", "Chidi", "+2348000000003", "3G-Urban")),
  ];
  const html = render(runs);

  it("sits right below the stage, above the dossier, the verdicts ledger and the matrix", () => {
    inOrder(html, [
      'aria-label="Brick phone"',
      '<div class="replay__controls"',
      '<div class="dossier">',
      "Proven hauntings (",
      "PBT vs. Ghost Callers",
    ]);
  });

  it("starts with the inline Beat-Tuner: label, a labelled range over the timeline, then the readout", () => {
    const deck = html.slice(at(html, '<div class="replay__controls"'));
    const length = buildTimeline(BROKEN.trace, BROKEN.target.serviceCode).length;
    inOrder(deck, ['class="tuner"', "tuner__label", 'class="tuner__input"', "tuner__readout", 'aria-label="Bank mode"']);
    const input = /<input class="tuner__input"[^>]*>/.exec(deck)?.[0] ?? "";
    for (const attribute of ['type="range"', 'min="0"', `max="${length}"`, 'step="1"', 'value="0"']) {
      expect(input).toContain(attribute);
    }
    expect(deck).toContain('aria-label="Replay position"');
    expect(deck).toContain('aria-valuetext="Before the first beat"');
  });

  it("offers one caller network preset per caller, the selected one pressed", () => {
    expect(html).toContain('role="group" aria-label="Caller"');
    for (const [name, network] of [
      ["Mama Ngozi", "2G Weak"],
      ["Musa", "2G Rural"],
      ["Chidi", "3G Urban"],
    ] as const) {
      expect(html).toContain(
        `<span class="preset__name">${name}</span><span class="preset__sep" aria-hidden="true"> · </span><span class="preset__network">${network}</span>`,
      );
    }
    expect(html).toMatch(/class="replay__button preset" aria-pressed="true"><span class="preset__name">Mama Ngozi</);
    expect(html.match(/class="replay__button preset" aria-pressed="false"/g)).toHaveLength(2);
  });

  it("marks Play as the primary key and offers 1x, 2x and 4x", () => {
    expect(html).toContain('class="replay__button replay__button--primary">Play</button>');
    for (const speed of UI_CONFIG.replay.speeds) expect(html).toContain(`>${speed}x<`);
    expect(UI_CONFIG.replay.speeds).toEqual([1, 2, 4]);
  });

  it("keeps the upload dropzone and its empty polite status inside the deck", () => {
    const deck = html.slice(at(html, '<div class="replay__controls"'), at(html, '<div class="dossier">'));
    expect(deck).toContain('<div class="deck__upload"><label class="upload">');
    expect(deck).toContain('<p class="upload__status" role="status" aria-live="polite"></p>');
  });
});

describe("Dossier below the deck", () => {
  const html = render([loaded("a-broken", BROKEN), loaded("b-fixed", FIXED)]);

  it("shows the caller thoughts beside the scorecard, then the verdicts ledger and the matrix", () => {
    inOrder(html, [
      '<div class="replay__controls"',
      '<div class="dossier__thoughts">',
      "Caller thoughts",
      "No thoughts yet.",
      '<div class="dossier__scorecard">',
      "SCORECARD-PROBE",
      "report__column--proven",
      "report__column--unproven",
      "PBT vs. Ghost Callers",
    ]);
  });

  it("still shows the scorecard, below the deck, when no run is loaded", () => {
    const empty = render([], "none");
    inOrder(empty, ["No runs loaded.", '<div class="replay__controls"', "SCORECARD-PROBE", "PBT vs. Ghost Callers"]);
    expect(empty).not.toContain("Caller thoughts");
  });
});

describe("Tuner", () => {
  it("places the needle at (cursor + 1) / length and a tall tick on every dial or redial", () => {
    const timeline = buildTimeline(BROKEN.trace, BROKEN.target.serviceCode);
    const html = renderToStaticMarkup(<Tuner timeline={timeline} cursor={timeline.length / 2 - 1} onSeek={() => {}} />);
    expect(html).toContain('<span class="tuner__needle" style="left:50%"></span>');
    const calls = timeline.filter((beat) => beat.kind === "type" && beat.call).length;
    expect(html.match(/tuner__tick--call/g)).toHaveLength(calls);
    expect(html.match(/class="tuner__tick/g)).toHaveLength(timeline.length);
    expect(html).toContain(`aria-valuetext="Beat ${timeline.length / 2} of ${timeline.length}"`);
    expect(html).toContain(`>${String(timeline.length / 2).padStart(2, "0")} / ${String(timeline.length).padStart(2, "0")}<`);
  });
});

describe("Phone keys", () => {
  const html = renderToStaticMarkup(
    <SoundProvider>
      <DialTab />
    </SoundProvider>,
  );

  it("tags every key with its phone key, so Call and End can carry their own ink", () => {
    expect(html).toMatch(/data-key="call" aria-label="Call"/);
    expect(html).toMatch(/data-key="end" aria-label="End"/);
    expect(html.match(/data-key="/g)).toHaveLength(17);
  });
});

describe("Dial stage", () => {
  const html = renderToStaticMarkup(
    <SoundProvider>
      <DialTab />
    </SoundProvider>,
  );

  it("keeps the editorial panels left, the phone right, and the bank mode on a deck below", () => {
    inOrder(html, [
      "stage__headline",
      'aria-label="How to dial"',
      'aria-label="Test ledger"',
      'aria-label="Last reply"',
      'aria-label="Brick phone"',
      'class="dial__deck"',
    ]);
    expect(html).not.toContain("eyebrow--live");
    expect(html).toContain('class="replay__button replay__button--broken" aria-pressed="true">Broken</button>');
    expect(html).toContain('class="replay__button replay__button--fixed" aria-pressed="false">Fixed</button>');
  });
});
