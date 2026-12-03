import { useEffect, useMemo, useState } from "react";
import type { KeyboardEvent } from "react";
import { PLANTED_BUGS } from "@ghost-callers/haunted-bank/engine";
import { Banner } from "./Banner.js";
import { ReplayTab } from "./ReplayTab.js";
import { SoundProvider, useSound } from "./audio/SoundContext.js";
import { UI_CONFIG } from "./config.js";
import { DialTab } from "./dial/DialTab.js";
import { loadLibrary } from "./runs/load.js";
import type { RunLibrary } from "./runs/load.js";
import { evalModules, fixtureModules, pbtModules } from "./runs/sources.js";
import { exorcismDiff, pbtMatrix, runFacts } from "./runs/stats.js";
import oflUrl from "./assets/fonts/OFL.txt?url";

type TabId = "replay" | "dial";

interface TabSpec {
  readonly id: TabId;
  readonly label: string;
}

const TABS: readonly TabSpec[] = [
  { id: "replay", label: "Watch Ghost Replay" },
  { id: "dial", label: `Dial ${UI_CONFIG.serviceCode} Yourself` },
];

const tabDomId = (id: TabId): string => `tab-${id}`;
const panelDomId = (id: TabId): string => `panel-${id}`;

export function App() {
  return (
    <SoundProvider>
      <AppShell />
    </SoundProvider>
  );
}

function MuteToggle() {
  const sound = useSound();
  const unavailable = !sound.available;
  const onToggle = sound.withGesture(() => sound.setMuted(!sound.muted));
  return (
    <button
      type="button"
      className="mute-toggle"
      aria-pressed={sound.muted}
      disabled={unavailable}
      title={unavailable ? "Sound is not available in this browser" : undefined}
      onClick={onToggle}
    >
      {sound.muted ? "Sound: off" : "Sound: on"}
    </button>
  );
}

function AppShell() {
  const sound = useSound();
  const [active, setActiveTab] = useState<TabId>("replay");
  const [library, setLibrary] = useState<RunLibrary | null>(null);

  function setActive(id: TabId): void {
    sound.engine.stopAll();
    setActiveTab(id);
  }

  useEffect(() => {
    let cancelled = false;
    void loadLibrary({ evalModules, fixtureModules, pbtModules }).then((loaded) => {
      if (!cancelled) setLibrary(loaded);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const facts = useMemo(() => (library === null ? [] : library.runs.map(runFacts)), [library]);
  const diff = useMemo(() => exorcismDiff(facts), [facts]);
  const matrix = useMemo(() => pbtMatrix(library?.pbt ?? null, PLANTED_BUGS, facts), [library, facts]);

  function onTabKeyDown(event: KeyboardEvent<HTMLButtonElement>, index: number): void {
    let next: number;
    if (event.key === "ArrowRight") next = (index + 1) % TABS.length;
    else if (event.key === "ArrowLeft") next = (index - 1 + TABS.length) % TABS.length;
    else return;
    const tab = TABS[next];
    if (tab === undefined) return;
    event.preventDefault();
    setActive(tab.id);
    document.getElementById(tabDomId(tab.id))?.focus();
  }

  return (
    <div className="app">
      <header className="app__header">
        <h1 className="app__title">Ghost Callers</h1>
        <MuteToggle />
      </header>

      {library === null ? (
        <p className="notice" role="status">
          Loading runs…
        </p>
      ) : (
        <Banner source={library.source} runCount={library.runs.length} diff={diff} skipped={library.skipped} />
      )}

      <div className="tabs" role="tablist" aria-label="Demo mode">
        {TABS.map((tab, index) => (
          <button
            key={tab.id}
            type="button"
            role="tab"
            id={tabDomId(tab.id)}
            className="tabs__tab"
            aria-selected={active === tab.id}
            aria-controls={panelDomId(tab.id)}
            tabIndex={active === tab.id ? 0 : -1}
            onClick={() => setActive(tab.id)}
            onKeyDown={(event) => onTabKeyDown(event, index)}
          >
            {tab.label}
          </button>
        ))}
      </div>

      <main>
        <section
          role="tabpanel"
          id={panelDomId("replay")}
          aria-labelledby={tabDomId("replay")}
          hidden={active !== "replay"}
          className="panel"
        >
          {library !== null && <ReplayTab library={library} matrix={matrix} active={active === "replay"} />}
        </section>
        <section
          role="tabpanel"
          id={panelDomId("dial")}
          aria-labelledby={tabDomId("dial")}
          hidden={active !== "dial"}
          className="panel"
        >
          <DialTab active={active === "dial"} />
        </section>
      </main>

      <footer className="footer">
        <a href={oflUrl}>VT323 font, SIL Open Font License 1.1</a>
        <span aria-hidden="true"> · </span>
        <span>All names, numbers and accounts are synthetic.</span>
      </footer>
    </div>
  );
}
