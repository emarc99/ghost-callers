/**
 * Every timing, LCD default, signal bar count, audio parameter, copy feedback
 * time and Dial-tab setting of the web app lives here, not in components.
 *
 * Protocol limits (screen ceiling, session lifetime, reply deadline) never
 * live here. They come from each run's own `phoneConfig` or from the engine's
 * `DEFAULT_BANK_CONFIG`.
 */

export type Speed = 1 | 2 | 4;

export interface AudioConfig {
  /** Master gain. */
  readonly gain: number;
  /** DTMF tone length. */
  readonly dtmfMs: number;
  /** Neutral click played for a masked key. */
  readonly clickHz: number;
  readonly clickMs: number;
  /** 2G static blip when the signal bars fall. */
  readonly staticMs: number;
  /** Band-pass centre and quality for the static blip. */
  readonly staticBandHz: number;
  readonly staticQ: number;
  /** Sustained flatline tone at the tombstone. */
  readonly flatlineHz: number;
  readonly flatlineMs: number;
  /** Rising chime notes at the exorcised stamp. */
  readonly chimeHz: readonly number[];
  readonly chimeNoteMs: number;
}

export interface UiConfig {
  /** Tab label and the service code the Dial tab accepts. */
  readonly serviceCode: string;
  readonly replay: {
    readonly speeds: readonly Speed[];
    /** Recorded milliseconds to replay milliseconds. */
    readonly timeScale: number;
    readonly minBeatMs: number;
    readonly maxBeatMs: number;
    /** Gap between lit keys inside a type Beat. */
    readonly keyGapMs: number;
    /** Length of the last show Beat. */
    readonly endBeatMs: number;
    /** Live Thought Toast: how long one new thought stays above the phone before it is gone. */
    readonly toastMs: number;
  };
  /** EVP Spectrum: how many bands the call's steps are folded into. */
  readonly evp: { readonly bands: number };
  readonly lcd: {
    /** Used when the persona has no `largeTextMode`. */
    readonly charsPerLine: number;
    readonly linesPerPage: number;
    /** Auto page flip during replay, divided by the speed. */
    readonly pageFlipMs: number;
    /** VT323 advance width divided by the em size, for font sizing. */
    readonly glyphAspect: number;
  };
  readonly signal: { readonly maxBars: number };
  readonly audio: AudioConfig;
  readonly copyFeedbackMs: number;
  readonly dial: {
    /** Synthetic MSISDN seeded into the Dial tab's test ledger. */
    readonly phoneNumber: string;
    readonly serverDelayScale: number;
    readonly pulseTickMs: number;
    readonly maxTypedLength: number;
  };
  /** Load Your Own run.json: files larger than this are rejected unread. */
  readonly upload: { readonly maxBytes: number };
}

function deepFreeze<T extends object>(value: T): T {
  for (const child of Object.values(value)) {
    if (typeof child === "object" && child !== null && !Object.isFrozen(child)) {
      deepFreeze(child);
    }
  }
  return Object.freeze(value);
}

export const UI_CONFIG: UiConfig = deepFreeze({
  serviceCode: "*919#",
  replay: {
    speeds: [1, 2, 4],
    timeScale: 0.15,
    minBeatMs: 600,
    maxBeatMs: 4000,
    keyGapMs: 180,
    endBeatMs: 1500,
    toastMs: 3500,
  },
  evp: { bands: 12 },
  lcd: {
    charsPerLine: 20,
    linesPerPage: 6,
    pageFlipMs: 1400,
    glyphAspect: 0.5,
  },
  signal: { maxBars: 4 },
  audio: {
    gain: 0.12,
    dtmfMs: 110,
    clickHz: 2000,
    clickMs: 25,
    staticMs: 160,
    staticBandHz: 1800,
    staticQ: 0.9,
    flatlineHz: 880,
    flatlineMs: 2400,
    chimeHz: [523.25, 659.25, 783.99, 1046.5],
    chimeNoteMs: 110,
  },
  copyFeedbackMs: 2000,
  dial: {
    phoneNumber: "+2348000000050",
    serverDelayScale: 1,
    pulseTickMs: 250,
    maxTypedLength: 20,
  },
  upload: { maxBytes: 1_048_576 },
});
