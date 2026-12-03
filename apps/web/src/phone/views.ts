// View models the Phone draws. Plain data: the replay frame and the Dial tab
// build them, `Phone.tsx` only renders them. Every string is already masked.

export type LcdView =
  | { readonly kind: "idle"; readonly hint: string; readonly typed: string | null }
  | {
      readonly kind: "screen";
      readonly text: string;
      readonly replyKind: "CON" | "END";
      readonly typed: string | null;
    }
  | { readonly kind: "status"; readonly label: string; readonly typed: string | null };

export interface PulseView {
  readonly state: "idle" | "beating" | "resting" | "flatline";
  /** Clamped to 0..lifetimeMs. */
  readonly remainingMs: number;
  readonly lifetimeMs: number;
  /** PROTOCOL_CONFIG_METADATA lists sessionLifetimeMs as an assumption. */
  readonly assumed: boolean;
}
