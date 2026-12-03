// A function-driven Gateway for tests. Test-only: never exported from index.ts
// and never imported by runtime source. Uses no network, clock or randomness.

import { err, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result, UssdRequest } from "@ghost-callers/protocol";
import type { Gateway, GatewayResponse } from "@ghost-callers/phone";

/** What a gateway function returns for one request. */
export type FnAnswer = GatewayResponse | ErrorValue;

export interface FnGateway {
  readonly gateway: Gateway;
  /** Every request received, in order. */
  readonly requests: UssdRequest[];
}

function isErrorValue(value: FnAnswer): value is ErrorValue {
  return "code" in value && "message" in value;
}

/** Answers each request from a function of its `text` and records every request. */
export function createFnGateway(fn: (text: string) => FnAnswer): FnGateway {
  const requests: UssdRequest[] = [];
  const gateway: Gateway = {
    send(request: UssdRequest): Promise<Result<GatewayResponse, ErrorValue>> {
      requests.push(request);
      const answer = fn(request.text);
      return Promise.resolve(isErrorValue(answer) ? err(answer) : ok(answer));
    },
  };
  return { gateway, requests };
}

/** A `text/plain` reply that keeps the session open. */
export function con(body: string, serverMs = 200): GatewayResponse {
  return {
    httpReply: { status: 200, contentType: "text/plain", body: `CON ${body}` },
    serverMs,
  };
}

/** A `text/plain` reply that closes the session. */
export function end(body: string, serverMs = 200): GatewayResponse {
  return {
    httpReply: { status: 200, contentType: "text/plain", body: `END ${body}` },
    serverMs,
  };
}
