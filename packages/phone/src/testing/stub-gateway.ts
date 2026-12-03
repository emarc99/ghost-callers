// A scripted Gateway for tests. Test-only: never exported from index.ts and
// never imported by runtime source. Uses no network, clock or randomness.

import { err, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result, UssdRequest } from "@ghost-callers/protocol";
import type { PhoneConfig } from "../config.js";
import { dial, redial, sendInput } from "../session.js";
import type {
  Gateway,
  GatewayResponse,
  SessionErrorCode,
  SessionState,
  StepRecord,
} from "../session.js";

/** One scripted answer: a successful response, or an error the gateway returns. */
export type StubResponse = GatewayResponse | ErrorValue;

export interface StubGateway {
  readonly gateway: Gateway;
  /** Every request received, in order. */
  readonly requests: UssdRequest[];
}

function isErrorValue(value: StubResponse): value is ErrorValue {
  return "code" in value && "message" in value;
}

/**
 * Returns each scripted response in order and records every request it gets.
 * Once the script runs out, it returns a `stub_exhausted` error.
 */
export function createStubGateway(responses: readonly StubResponse[]): StubGateway {
  const requests: UssdRequest[] = [];
  let index = 0;
  const gateway: Gateway = {
    send(request: UssdRequest): Promise<Result<GatewayResponse, ErrorValue>> {
      requests.push(request);
      const next = responses[index];
      index += 1;
      if (next === undefined) {
        return Promise.resolve(
          err({ code: "stub_exhausted", message: "The stub script has no more responses." }),
        );
      }
      return Promise.resolve(isErrorValue(next) ? err(next) : ok(next));
    },
  };
  return { gateway, requests };
}

export type ScriptStep =
  | { readonly kind: "dial" }
  | { readonly kind: "sendInput"; readonly input: string }
  | { readonly kind: "redial" };

export interface ScriptRun {
  /** One record per step that was applied, in order. */
  readonly records: StepRecord[];
  /** Steps the phone rejected without recording (e.g. `session_closed`). */
  readonly rejections: ErrorValue<SessionErrorCode>[];
  /** The state after the last applied step; undefined if no step was applied. */
  readonly finalState: SessionState | undefined;
}

/** Applies `dial`, `sendInput` and `redial` steps in order. A step before the first dial is rejected. */
export async function runScript(
  config: PhoneConfig,
  steps: readonly ScriptStep[],
  gateway: Gateway,
): Promise<ScriptRun> {
  const records: StepRecord[] = [];
  const rejections: ErrorValue<SessionErrorCode>[] = [];
  let state: SessionState | undefined;

  for (const step of steps) {
    let outcome;
    if (step.kind === "dial") {
      outcome = await dial(config, gateway);
    } else if (state === undefined) {
      rejections.push({ code: "session_closed", message: "No session has been dialled." });
      continue;
    } else if (step.kind === "sendInput") {
      outcome = await sendInput(state, step.input, gateway);
    } else {
      outcome = await redial(state, gateway);
    }
    if (!outcome.ok) {
      rejections.push(outcome.error);
      continue;
    }
    state = outcome.value.state;
    records.push(outcome.value.record);
  }

  return { records, rejections, finalState: state };
}
