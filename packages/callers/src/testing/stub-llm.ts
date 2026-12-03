// A scripted LlmClient for tests. Test-only: never exported from index.ts and
// never imported by runtime source. Uses no network, clock or randomness.

import { err, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import type { LlmClient, LlmErrorCode, LlmRequest, LlmResponse } from "../llm.js";

/** One scripted answer: the reply text, or an error the client returns. */
export type StubLlmReply = string | ErrorValue<LlmErrorCode>;

export interface StubLlm {
  readonly client: LlmClient;
  /** Every request received, in order. */
  readonly requests: LlmRequest[];
}

/**
 * Returns each scripted reply in order and records every request.
 * Once the script runs out, it returns an `llm_bad_response` error.
 */
export function createStubLlm(script: readonly StubLlmReply[]): StubLlm {
  const requests: LlmRequest[] = [];
  let index = 0;
  const client: LlmClient = {
    complete(request: LlmRequest): Promise<Result<LlmResponse, ErrorValue<LlmErrorCode>>> {
      requests.push(request);
      const next = script[index];
      index += 1;
      if (next === undefined) {
        return Promise.resolve(
          err({ code: "llm_bad_response", message: "The stub script has no more replies." }),
        );
      }
      return Promise.resolve(typeof next === "string" ? ok({ text: next }) : err(next));
    },
  };
  return { client, requests };
}
