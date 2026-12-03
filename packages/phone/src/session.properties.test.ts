import fc from "fast-check";
import { checkSessionLifetime, resolveConfig, validateResponse } from "@ghost-callers/protocol";
import { describe, expect, it } from "vitest";
import { arbStubbedScript } from "./testing/arbitraries.js";
import { createStubGateway, runScript } from "./testing/stub-gateway.js";
import type { StubResponse } from "./testing/stub-gateway.js";

const FIXED_SEED = 20260101;

function isGatewayResponse(r: StubResponse): r is Exclude<StubResponse, { code: string }> {
  return "httpReply" in r;
}

describe("session step status mapping", () => {
  // Feature: simulated-phone, Property 12: The session status always matches what happened on the wire
  it("Property 12: status matches what happened on the wire", async () => {
    // **Validates: Requirements 5.11, 5.12, 6.4, 6.5, 6.6**
    await fc.assert(
      fc.asyncProperty(arbStubbedScript, async ({ config, steps, responses }) => {
        const stub = createStubGateway(responses);
        const run = await runScript(config, steps, stub.gateway);
        const protocolConfigResult = resolveConfig(config.protocol);
        expect(protocolConfigResult.ok).toBe(true);
        if (!protocolConfigResult.ok) return;
        const protocolConfig = protocolConfigResult.value;

        let calls = 0;
        for (const r of run.records) {
          const preSendExpired = r.status === "expired" && r.replyKind === null;
          if (preSendExpired) {
            // No gateway call, no draws' worth of time.
            expect(r.serverMs).toBe(0);
            expect(r.networkMs).toBe(0);
            expect(r.dropped).toBe(false);
            expect(r.screenText).toBe("");
            expect(r.error).toBeUndefined();
            continue;
          }
          const resp = responses[calls];
          calls += 1;
          expect(resp).toBeDefined();
          if (resp === undefined) return;

          expect(r.status === "dropped").toBe(r.dropped);
          if (r.dropped) {
            expect(r.screenText).toBe("");
            expect(r.replyKind).toBeNull();
            expect(r.error).toBeUndefined();
            continue;
          }

          const validated = isGatewayResponse(resp) ? validateResponse(resp.httpReply) : undefined;
          const shouldFail = validated === undefined || !validated.ok;
          expect(r.status === "failed").toBe(shouldFail);
          if (shouldFail) {
            expect(r.error).toBeDefined();
            expect(r.screenText).toBe("");
            continue;
          }
          expect(r.error).toBeUndefined();
          if (validated === undefined || !validated.ok) return;
          const lifetime = checkSessionLifetime(r.elapsedSessionMs, protocolConfig);
          const expired = lifetime.ok && lifetime.value.expired;
          const expected = expired ? "expired" : validated.value.kind === "END" ? "ended" : "open";
          expect(r.status).toBe(expected);
        }
        expect(stub.requests.length).toBe(calls);

        // Every status except open closes the session.
        for (let i = 0; i + 1 < run.records.length; i += 1) {
          const current = run.records[i];
          const next = run.records[i + 1];
          if (current === undefined || next === undefined) continue;
          if (next.input !== "") expect(current.status).toBe("open");
        }
        const last = run.records[run.records.length - 1];
        expect(run.finalState?.status).toBe(last?.status);
      }),
      { numRuns: 100, seed: FIXED_SEED },
    );
  });
});

describe("session clock", () => {
  // Feature: simulated-phone, Property 14: The session clock only moves forward
  it("Property 14: the session clock only moves forward", async () => {
    // **Validates: Requirements 6.2, 6.9**
    await fc.assert(
      fc.asyncProperty(arbStubbedScript, async ({ config, steps, responses }) => {
        const stub = createStubGateway(responses);
        const run = await runScript(config, steps, stub.gateway);

        let previousSessionId: string | undefined;
        let previousElapsed = 0;
        for (const r of run.records) {
          // A dial or redial starts a new session, so the clock base is 0.
          const startsSession = r.sessionId !== previousSessionId;
          const base = startsSession ? 0 : previousElapsed;
          if (startsSession) expect(r.simulatedReadTypeMs).toBe(0);
          expect(r.simulatedReadTypeMs).toBeGreaterThanOrEqual(0);
          expect(r.networkMs).toBeGreaterThanOrEqual(0);
          expect(r.serverMs).toBeGreaterThanOrEqual(0);
          expect(r.elapsedSessionMs).toBe(base + r.simulatedReadTypeMs + r.networkMs + r.serverMs);
          expect(r.elapsedSessionMs).toBeGreaterThanOrEqual(base);
          previousSessionId = r.sessionId;
          previousElapsed = r.elapsedSessionMs;
        }
      }),
      { numRuns: 100, seed: FIXED_SEED },
    );
  });
});

describe("session replay", () => {
  // Feature: simulated-phone, Property 15: Replaying the same script from the same seed is exact
  it("Property 15: replaying the same script from the same seed is exact", async () => {
    // **Validates: Requirements 6.10**
    await fc.assert(
      fc.asyncProperty(arbStubbedScript, async ({ config, steps, responses }) => {
        const first = await runScript(config, steps, createStubGateway(responses).gateway);
        const second = await runScript(config, steps, createStubGateway(responses).gateway);
        expect(second.records).toEqual(first.records);
        expect(second.finalState).toEqual(first.finalState);
      }),
      { numRuns: 100, seed: FIXED_SEED },
    );
  });
});
