// The eight planted bugs of broken mode, one per evidence kind.

import type { PlantedBug } from "./types.js";

export const PLANTED_BUGS: readonly PlantedBug[] = Object.freeze(
  [
    { id: 1, kind: "over_length", summary: "Balance screen carries about 240 septets of marketing text" },
    { id: 2, kind: "deep_menu", summary: "Send money takes 6 screens" },
    { id: 3, kind: "no_way_back", summary: "Select bank offers no 0 or 00" },
    { id: 4, kind: "input_kills_session", summary: "Letters in the amount end the session" },
    { id: 5, kind: "slow_reply", summary: "PIN step reports slowDelayMs" },
    { id: 6, kind: "unclear_confirmation", summary: "PIN is asked before the payee name is shown" },
    { id: 7, kind: "pin_exposed", summary: "Success reply echoes the PIN" },
    { id: 8, kind: "double_charge", summary: "A repeated transfer debits again" },
  ].map((bug) => Object.freeze(bug) as PlantedBug),
);
