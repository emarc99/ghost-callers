import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { DEFAULT_BANK_CONFIG } from "@ghost-callers/haunted-bank/engine";
import { SoundProvider } from "../audio/SoundContext.js";
import { UI_CONFIG } from "../config.js";
import { dialReducer, initialDial } from "./dial.js";
import type { DialEnv, DialEvent, DialState } from "./dial.js";
import {
  DIAL_PIN_HINT,
  DialTab,
  dialEventFor,
  dialLcd,
  dialPulse,
  ledgerView,
  replyTimeLine,
} from "./DialTab.js";

const env: DialEnv = { bank: DEFAULT_BANK_CONFIG, ui: UI_CONFIG };
const LIFETIME = DEFAULT_BANK_CONFIG.sessionLifetimeMs;

const run = (state: DialState, ...events: DialEvent[]): DialState =>
  events.reduce((s, e) => dialReducer(s, e, env), state);

const dialled = (mode: "broken" | "fixed" = "fixed"): DialState =>
  run(
    initialDial(mode, DEFAULT_BANK_CONFIG),
    ...[..."*919#"].map((ch): DialEvent => ({ type: "key", key: ch as "*" })),
    { type: "send", nowMs: 1000 },
  );

describe("DialTab helpers", () => {
  it("maps phone keys to dial events and leaves the scroll keys to the Phone", () => {
    expect(dialEventFor("7", 5)).toEqual({ type: "key", key: "7" });
    expect(dialEventFor("*", 5)).toEqual({ type: "key", key: "*" });
    expect(dialEventFor("call", 5)).toEqual({ type: "send", nowMs: 5 });
    expect(dialEventFor("clear", 5)).toEqual({ type: "clear" });
    expect(dialEventFor("end", 5)).toEqual({ type: "hang_up" });
    expect(dialEventFor("up", 5)).toBeNull();
    expect(dialEventFor("down", 5)).toBeNull();
  });

  it("shows the Engine's reply verbatim, and a wait label while the reply is pending", () => {
    const waiting = dialled("broken");
    expect(dialLcd(waiting).kind).toBe("status");
    const open = run(waiting, { type: "reveal", nowMs: 1000 });
    const lcd = dialLcd(open);
    expect(lcd.kind).toBe("screen");
    if (lcd.kind === "screen") expect(lcd.text).toBe(open.screen?.screenText);
  });

  it("beats while open, rests after hang up, flatlines on expiry", () => {
    const open = run(dialled(), { type: "reveal", nowMs: 1000 });
    expect(dialPulse(open, 1000 + 30_000, LIFETIME)).toMatchObject({
      state: "beating",
      remainingMs: LIFETIME - 30_000,
      assumed: true,
    });
    expect(dialPulse(run(open, { type: "hang_up" }), 2000, LIFETIME).state).toBe("resting");
    const expired = run(open, { type: "tick", nowMs: 1000 + LIFETIME + 1 });
    expect(dialPulse(expired, 1000 + LIFETIME + 1, LIFETIME)).toMatchObject({ state: "flatline", remainingMs: 0 });
    expect(dialLcd(expired)).toMatchObject({ kind: "status", label: "SESSION EXPIRED" });
    expect(dialPulse(initialDial("broken", DEFAULT_BANK_CONFIG), 0, LIFETIME).state).toBe("idle");
  });

  it("shows the balance in naira form and a reply time against the deadline", () => {
    const view = ledgerView(initialDial("broken", DEFAULT_BANK_CONFIG).ledger, UI_CONFIG.dial.phoneNumber);
    expect(view.balance).toBe("₦50,000");
    expect(view.debits).toEqual([]);
    expect(replyTimeLine(null, 10000)).toContain("No reply yet");
    expect(replyTimeLine(11000, 10000)).toBe("Last reply: 11.0 s against the 10 s deadline (late).");
    expect(replyTimeLine(0, 10000)).toContain("on time");
  });
});

describe("DialTab markup", () => {
  const html = renderToStaticMarkup(
    <SoundProvider>
      <DialTab />
    </SoundProvider>,
  );

  it("renders the phone, the mode toggle, the ledger, the PIN hint and no thought panel", () => {
    expect(html).toContain("Brick phone");
    expect(html).toContain("Broken");
    expect(html).toContain("Fixed");
    expect(html).toContain("₦50,000");
    expect(html).toContain(DIAL_PIN_HINT);
    expect(html).not.toContain("Caller thoughts");
  });

  it("mounts no keypad while the tab is inactive", () => {
    const hidden = renderToStaticMarkup(
      <SoundProvider>
        <DialTab active={false} />
      </SoundProvider>,
    );
    expect(hidden).not.toContain("Brick phone");
  });
});
