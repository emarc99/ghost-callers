---
inclusion: fileMatch
fileMatchPattern: ["apps/web/**"]
---

# Demo design (`apps/web`)

The judges' first impression is a 2000s brick phone with no login. Replay mode must work with the LLM and network down: it loads committed eval runs as static JSON.

## Look

- Monochrome green LCD: background `#9BBC0F`, ink `#0F380F` (6.0:1 contrast, passes WCAG AA). Use only these two colours inside the screen.
- Font: `VT323` (SIL OFL), self-hosted with its licence file. Don't load it from a third-party font CDN.
- LCD line width follows the persona's screen. Chidi's large-text mode shows fewer characters per line and scrolls more.
- Don't copy a real device's silhouette, logo or keypad layout details.

## Layout

- **Exorcism Diff banner** at the top, readable before anyone presses Play, e.g. `Broken *919#: 3 callers · 11 proven hauntings · 2 double debits · 0/3 transfers` against `Fixed *919#: 3 callers · 0 proven hauntings · 0 double debits · 3/3 transfers`. Compute the numbers from committed runs; never hard-code them.
- **Two tabs:** `Watch Ghost Replay` (default; plays committed runs) and `Dial *919# Yourself` (the keypad drives `@ghost-callers/haunted-bank/engine` in the browser, with a Broken/Fixed toggle).
- **Left:** the phone. **Right:** the caller's thought panel, one thought per keypress.

## Phone behaviour

- Each key lights up on press and plays its DTMF tone.
- Signal bars drop with a 2G static blip when the network wobbles.
- **Session Pulse:** an LCD countdown that drains, with a subtle heartbeat that flatlines when the session dies.
- **Death:** the LCD fades, the pulse flatlines, and a tombstone rises with an epitaph from `packages/report`, e.g. "Here lies Mama Ngozi, who sent ₦5,000 but timed out at the PIN."
- **Fixed-bank success:** a green-light chime and the LCD stamp `LINE EXORCISED · 0 HAUNTINGS`, with "Transfer cleared. This caller rests in peace."

## Report

- Each haunting is a card showing its receipt, e.g. `E3 over_length: balance screen is 241 chars, limit 182`.
- `Copy Bug Receipt` copies a paste-ready Markdown GitHub issue: dial chain, evidence id, elapsed time, and ledger proof when relevant.
- Whispers are greyed out with their reason. Never hide them.
- **PBT vs. Ghost Callers matrix** (collapsible): for each planted bug, whether the fast-check property tests caught it and whether Ghost Callers caught it. Build it from recorded test and eval results, not hand-typed claims.

## Audio (Web Audio API only, no samples)

- DTMF per ITU-T Q.23. Rows are 697, 770, 852 and 941 Hz; columns are 1209, 1336 and 1477 Hz. Key `1` = 697 + 1209, `0` = 941 + 1336, `*` = 941 + 1209, `#` = 941 + 1477.
- 2G static blip: a short filtered noise burst. Flatline: a sustained sine. Success: a short rising chime.
- Create the `AudioContext` only after a user gesture (autoplay policy) and provide a mute toggle.
- Respect `prefers-reduced-motion` for the fade and tombstone animations.
