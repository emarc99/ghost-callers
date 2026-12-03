import { createContext, useCallback, useContext, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { UI_CONFIG } from "../config.js";
import { browserAudioContext, createSoundEngine } from "./sound.js";
import type { SoundEngine } from "./sound.js";

export interface SoundApi {
  /** The one engine of this page. Its AudioContext does not exist until a gesture handler calls `unlock()`. */
  readonly engine: SoundEngine;
  /** False once an `unlock()` found no Web Audio. Re-read after each gesture, so the mute toggle can disable itself. */
  readonly available: boolean;
  readonly muted: boolean;
  /** Stops sustained sounds when muting. */
  readonly setMuted: (muted: boolean) => void;
  /**
   * Wrap a click or key handler: `engine.unlock()` runs first, then the handler.
   * This is the only place `unlock()` is called, and no effect uses it.
   */
  readonly withGesture: <Args extends readonly unknown[]>(
    handler: (...args: Args) => void,
  ) => (...args: Args) => void;
}

const SoundContext = createContext<SoundApi | null>(null);

export interface SoundProviderProps {
  readonly children: ReactNode;
  /** Tests pass a prebuilt engine; the page passes none and gets the browser one. */
  readonly engine?: SoundEngine;
}

export function SoundProvider({ children, engine: provided }: SoundProviderProps) {
  // Creating the engine never touches AudioContext: the factory runs only inside `unlock()`.
  const [created] = useState<SoundEngine>(() => createSoundEngine(browserAudioContext, UI_CONFIG.audio));
  const engine = provided ?? created;
  const [available, setAvailable] = useState<boolean>(() => engine.available);
  const [muted, setMutedState] = useState<boolean>(() => engine.muted);

  const withGesture = useCallback(
    <Args extends readonly unknown[]>(handler: (...args: Args) => void) =>
      (...args: Args): void => {
        engine.unlock();
        setAvailable(engine.available);
        handler(...args);
      },
    [engine],
  );

  const setMuted = useCallback(
    (value: boolean): void => {
      engine.setMuted(value);
      setMutedState(value);
    },
    [engine],
  );

  const api = useMemo<SoundApi>(
    () => ({ engine, available, muted, setMuted, withGesture }),
    [engine, available, muted, setMuted, withGesture],
  );

  return <SoundContext.Provider value={api}>{children}</SoundContext.Provider>;
}

/** The page's sound API. Throws outside a `SoundProvider`. */
export function useSound(): SoundApi {
  const api = useContext(SoundContext);
  if (api === null) throw new Error("useSound must be used inside a SoundProvider");
  return api;
}
