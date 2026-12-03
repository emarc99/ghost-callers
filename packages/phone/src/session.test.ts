import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  detectWayBack,
  measureScreen,
  serializeText,
  validateResponse,
} from "@ghost-callers/protocol";
import type { HttpReply } from "@ghost-callers/protocol";
import type { PhoneConfig } from "./config.js";
import { readTypeTime } from "./human.js";
import { computeDropped, computeNetworkMs } from "./network.js";
import type { NetworkProfile } from "./network.js";
import { nextDraw } from "./prng.js";
import { dial, redial, sendInput } from "./session.js";
import type { StepOutcome } from "./session.js";
import { arbStubbedScript } from "./testing/arbitraries.js";
import { createStubGateway, runScript } from "./testing/stub-gateway.js";
import type { StubResponse } from "./testing/stub-gateway.js";

const NETWORK: NetworkProfile = {
  name: "test-net",
  networkCode: "GHOST-TEST",
  latencyMs: 1000,
  jitterMs: 400,
  dropProbability: 0,
};

function makeConfig(overrides: Partial<PhoneConfig> = {}): PhoneConfig {
  return {
    seed: 42,
    phoneNumber: "+2348000000001",
    serviceCode: "*919#",
    network: NETWORK,
    human: { readingWpm: 120, keypressSeconds: 0.5 },
    ...overrides,
  };
}

const con = (body: string, serverMs = 200): StubResponse => ({
  httpReply: { status: 200, contentType: "text/plain", body: `CON ${body}` },
  serverMs,
});
const end = (body: string, serverMs = 200): StubResponse => ({
  httpReply: { status: 200, contentType: "text/plain", body: `END ${body}` },
  serverMs,
});

function unwrap<T, E>(result: { ok: true; value: T } | { ok: false; error: E }): T {
  if (!result.ok) throw new Error(`expected ok, got ${JSON.stringify(result.error)}`);
  return result.value;
}

describe("requests sent to the gateway", () => {
  it("dial sends empty text and the profile's networkCode", async () => {
    const stub = createStubGateway([con("1. Balance\n0. Back")]);
    unwrap(await dial(makeConfig(), stub.gateway));
    expect(stub.requests).toHaveLength(1);
    expect(stub.requests[0]).toMatchObject({
      serviceCode: "*919#",
      phoneNumber: "+2348000000001",
      networkCode: "GHOST-TEST",
      text: "",
    });
  });

  it("later inputs send serializeText of the inputs under the dial's sessionId", async () => {
    const stub = createStubGateway([con("Menu"), con("Amount?"), con("Confirm?")]);
    const dialled = unwrap(await dial(makeConfig(), stub.gateway));
    const second = unwrap(await sendInput(dialled.state, "2", stub.gateway));
    unwrap(await sendInput(second.state, "5000", stub.gateway));

    const dialId = stub.requests[0]?.sessionId;
    expect(dialId).toBeDefined();
    expect(stub.requests.map((r) => r.sessionId)).toEqual([dialId, dialId, dialId]);
    expect(stub.requests[1]?.text).toBe(unwrap(serializeText(["2"])));
    expect(stub.requests[2]?.text).toBe(unwrap(serializeText(["2", "5000"])));
    expect(stub.requests[2]?.text).toBe("2*5000");
    expect(stub.requests[2]?.networkCode).toBe("GHOST-TEST");
  });
});

describe("rejected steps leave the state unchanged", () => {
  it("rejects an input containing * with input_contains_delimiter", async () => {
    const stub = createStubGateway([con("Menu")]);
    const { state } = unwrap(await dial(makeConfig(), stub.gateway));
    const before = structuredClone(state);
    const result = await sendInput(state, "1*2", stub.gateway);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("input_contains_delimiter");
    expect(state).toEqual(before);
    expect(stub.requests).toHaveLength(1);
  });

  it("rejects a send on a closed session with session_closed", async () => {
    const stub = createStubGateway([end("Bye")]);
    const { state } = unwrap(await dial(makeConfig(), stub.gateway));
    expect(state.status).toBe("ended");
    const before = structuredClone(state);
    const result = await sendInput(state, "1", stub.gateway);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error.code).toBe("session_closed");
    expect(state).toEqual(before);
    expect(stub.requests).toHaveLength(1);
  });
});

describe("redial", () => {
  it("starts a new session with empty text, a reset clock and redialCount + 1", async () => {
    const stub = createStubGateway([con("Menu"), con("Next"), con("Menu again")]);
    const dialled = unwrap(await dial(makeConfig(), stub.gateway));
    const sent = unwrap(await sendInput(dialled.state, "1", stub.gateway));
    expect(sent.state.elapsedSessionMs).toBeGreaterThan(0);

    const redialled = unwrap(await redial(sent.state, stub.gateway));
    expect(redialled.state.sessionId).not.toBe(sent.state.sessionId);
    expect(redialled.state.redialCount).toBe(sent.state.redialCount + 1);
    expect(redialled.record.redialCount).toBe(sent.state.redialCount + 1);
    expect(stub.requests[2]?.text).toBe("");
    expect(stub.requests[2]?.sessionId).toBe(redialled.state.sessionId);
    // The clock holds only this step's network and server time (no read/type time).
    expect(redialled.record.simulatedReadTypeMs).toBe(0);
    expect(redialled.record.elapsedSessionMs).toBe(
      redialled.record.networkMs + redialled.record.serverMs,
    );
    expect(redialled.state.inputs).toEqual([]);
  });

  it("gives distinct session ids across three redials", async () => {
    const stub = createStubGateway([con("a"), con("b"), con("c"), con("d")]);
    let outcome: StepOutcome = unwrap(await dial(makeConfig(), stub.gateway));
    const ids = [outcome.state.sessionId];
    for (let i = 1; i <= 3; i += 1) {
      outcome = unwrap(await redial(outcome.state, stub.gateway));
      ids.push(outcome.state.sessionId);
      expect(outcome.state.redialCount).toBe(i);
    }
    expect(new Set(ids).size).toBe(4);
    expect(new Set(stub.requests.map((r) => r.sessionId)).size).toBe(4);
  });
});

describe("PRNG draw order (Requirement 6.3)", () => {
  const seed = 7;
  const first = nextDraw({ state: seed });
  const second = nextDraw(first.next);

  it("uses the first draw for networkMs and the second for dropped", async () => {
    // Pick drop probabilities on either side of the second draw. The first
    // draw is not between them, so a swapped order would give a different result.
    const above: NetworkProfile = { ...NETWORK, dropProbability: Math.min(1, second.draw + 1e-9) };
    const below: NetworkProfile = { ...NETWORK, dropProbability: second.draw };

    const stubDropped = createStubGateway([con("Menu")]);
    const dropped = unwrap(await dial(makeConfig({ seed, network: above }), stubDropped.gateway));
    expect(dropped.record.networkMs).toBe(computeNetworkMs(above, first.draw));
    expect(dropped.record.dropped).toBe(computeDropped(above, second.draw));
    expect(dropped.record.dropped).toBe(true);

    const stubKept = createStubGateway([con("Menu")]);
    const kept = unwrap(await dial(makeConfig({ seed, network: below }), stubKept.gateway));
    expect(kept.record.networkMs).toBe(computeNetworkMs(below, first.draw));
    expect(kept.record.dropped).toBe(false);
    expect(kept.state.prng).toEqual(second.next);
  });
});

describe("step records", () => {
  it("records measureScreen, detectWayBack and the reply kind for a happy path", async () => {
    const body = "1. Balance\n2. Send money\n0. Back";
    const stub = createStubGateway([con(body, 350)]);
    const { state, record } = unwrap(await dial(makeConfig(), stub.gateway));
    const protocolConfig = state.config.protocolConfig;
    expect(record.status).toBe("open");
    expect(record.replyKind).toBe("CON");
    expect(record.screenText).toBe(body);
    expect(record.screen).toEqual(measureScreen(body, protocolConfig));
    expect(record.wayBack).toEqual(detectWayBack(body));
    expect(record.serverMs).toBe(350);
    expect(record.dropped).toBe(false);
    expect(record.replyLate).toBe(false);
    expect(record.menuDepth).toBe(1);
    expect(record.stepIndex).toBe(0);
    expect(record.error).toBeUndefined();
    expect(state.inputs).toEqual([]);
    expect(state.lastScreenText).toBe(body);
  });

  it("records an END reply as ended and closes the session", async () => {
    const stub = createStubGateway([con("Menu"), end("Done. Thank you.")]);
    const dialled = unwrap(await dial(makeConfig(), stub.gateway));
    const { state, record } = unwrap(await sendInput(dialled.state, "1", stub.gateway));
    expect(record.status).toBe("ended");
    expect(record.replyKind).toBe("END");
    expect(record.screenText).toBe("Done. Thank you.");
    expect(record.menuDepth).toBe(2);
    expect(state.status).toBe("ended");
  });

  it("records a failed step with the validateResponse error for an invalid HttpReply", async () => {
    const bad: HttpReply = { status: 200, contentType: "text/plain", body: "hello" };
    const stub = createStubGateway([{ httpReply: bad, serverMs: 120 }]);
    const { state, record } = unwrap(await dial(makeConfig(), stub.gateway));
    const validated = validateResponse(bad);
    expect(validated.ok).toBe(false);
    expect(record.status).toBe("failed");
    expect(record.replyKind).toBeNull();
    expect(record.screenText).toBe("");
    expect(record.screen).toEqual(measureScreen("", state.config.protocolConfig));
    expect(record.wayBack).toEqual(detectWayBack(""));
    if (!validated.ok) expect(record.error).toEqual(validated.error);
    expect(state.status).toBe("failed");
  });

  it("still sends a dropped step to the gateway and records no reply", async () => {
    const stub = createStubGateway([con("Menu")]);
    const network: NetworkProfile = { ...NETWORK, dropProbability: 1 };
    const { state, record } = unwrap(await dial(makeConfig({ network }), stub.gateway));
    expect(stub.requests).toHaveLength(1);
    expect(record.dropped).toBe(true);
    expect(record.status).toBe("dropped");
    expect(record.replyKind).toBeNull();
    expect(record.screenText).toBe("");
    expect(record.serverMs).toBe(0);
    expect(state.status).toBe("dropped");
  });
});

const BASE_RECORD_FIELDS = [
  "dropped",
  "elapsedSessionMs",
  "input",
  "menuDepth",
  "networkMs",
  "redialCount",
  "replyKind",
  "replyLate",
  "screen",
  "screenText",
  "serverMs",
  "serverMs",
  "sessionId",
  "simulatedReadTypeMs",
  "status",
  "stepIndex",
  "wayBack",
].filter((field, i, all) => all.indexOf(field) === i);

describe("step record shape", () => {
  // Feature: simulated-phone, Property 10: Every step record is complete, plain-JSON bookkeeping
  it("Property 10: every step record is complete, plain-JSON bookkeeping", async () => {
    // **Validates: Requirements 5.6, 5.7, 5.8, 6.1**
    await fc.assert(
      fc.asyncProperty(arbStubbedScript, async ({ config, steps, responses }) => {
        const stub = createStubGateway(responses);
        const run = await runScript(config, steps, stub.gateway);

        run.records.forEach((record, index) => {
          // Exact field set: `error` appears only on a failed step.
          const expectedFields =
            record.status === "failed" ? [...BASE_RECORD_FIELDS, "error"] : BASE_RECORD_FIELDS;
          expect(Object.keys(record).sort()).toEqual([...expectedFields].sort());
          if (record.status === "failed") expect(record.error).toBeDefined();

          // Plain JSON: a round trip changes nothing.
          expect(JSON.parse(JSON.stringify(record))).toEqual(record);

          expect(record.stepIndex).toBe(index);

          // Typed inputs are never empty, so "" marks a dial or redial.
          const previous = run.records[index - 1];
          if (record.input === "" || previous === undefined) {
            expect(record.simulatedReadTypeMs).toBe(0);
            expect(record.menuDepth).toBe(1);
          } else {
            // sendInput needs an open session, so the previous reply is on screen.
            expect(previous.status).toBe("open");
            expect(record.simulatedReadTypeMs).toBe(
              readTypeTime(previous.screenText, record.input, config.human),
            );
            expect(record.menuDepth).toBe(previous.menuDepth + 1);
          }
        });
      }),
      { numRuns: 100, seed: 20260101 },
    );
  });
});
