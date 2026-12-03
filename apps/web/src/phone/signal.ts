// Signal bars from a recorded step's network time. Pure: no DOM, clock or randomness.

import type { NetworkProfile, StepRecord } from "@ghost-callers/phone";

/**
 * 0 for a dropped record. Otherwise `maxBars` at or below the profile latency,
 * falling to 1 bar at `latencyMs + jitterMs`, and never rising as `networkMs`
 * grows.
 */
export function signalBars(
  record: Pick<StepRecord, "dropped" | "networkMs">,
  network: Pick<NetworkProfile, "latencyMs" | "jitterMs">,
  maxBars: number,
): number {
  if (record.dropped) return 0;
  if (network.jitterMs <= 0) return maxBars;
  const over = Math.max(0, record.networkMs - network.latencyMs) / network.jitterMs;
  const lost = Math.min(maxBars - 1, Math.ceil(over * (maxBars - 1)));
  return maxBars - lost;
}
