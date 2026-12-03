import { afterEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { encodeRequest } from "@ghost-callers/protocol";
import type { UssdRequest } from "@ghost-callers/protocol";
import { createGatewayAdapter } from "./gateway.js";
import type { FetchLike, FetchResponseLike } from "./gateway.js";

const REQUEST: UssdRequest = {
  sessionId: "sess-1",
  serviceCode: "*919#",
  phoneNumber: "+2348000000001",
  networkCode: "000000",
  text: "1*2",
};

const URL_TEXT = "https://secret-host.example/callback?token=abc";

const reply = (status: number, body: string, contentType: string | null): FetchResponseLike => ({
  status,
  headers: { get: (name) => (name.toLowerCase() === "content-type" ? contentType : null) },
  text: async () => body,
});

const make = (url: string, fetch: FetchLike, now: () => number = () => 0, timeoutMs = 1000) =>
  createGatewayAdapter({ url, fetch, now, timeoutMs });

afterEach(() => {
  vi.useRealTimers();
});

describe("createGatewayAdapter URL validation", () => {
  it.each(["https://example.test/ussd", "http://example.test/ussd"])("accepts %s", (url) => {
    const fetch = vi.fn<FetchLike>();
    expect(make(url, fetch).ok).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["/relative/path", "not a url", "", "ftp://example.test/ussd"])(
    "rejects %j with invalid_url",
    (url) => {
      const result = make(url, vi.fn<FetchLike>());
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.code).toBe("invalid_url");
    },
  );
});

describe("gateway send", () => {
  it("posts the encoded form body and returns a 500 reply unchanged", async () => {
    const fetch = vi.fn<FetchLike>(async () => reply(500, "garbage \u0000 body", null));
    const adapter = make(URL_TEXT, fetch);
    if (!adapter.ok) throw new Error("expected adapter");
    const result = await adapter.value.send(REQUEST);

    expect(fetch).toHaveBeenCalledTimes(1);
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe(URL_TEXT);
    expect(init.method).toBe("POST");
    expect(init.headers).toEqual({ "Content-Type": "application/x-www-form-urlencoded" });
    expect(init.body).toBe(encodeRequest(REQUEST));

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.httpReply).toEqual({
        status: 500,
        contentType: null,
        body: "garbage \u0000 body",
      });
    }
  });

  it("reports serverMs as the clock difference", async () => {
    const times = [100, 142];
    const now = () => times.shift() ?? 142;
    const fetch: FetchLike = async () => reply(200, "CON hi", "text/plain");
    const adapter = make("https://example.test/ussd", fetch, now);
    if (!adapter.ok) throw new Error("expected adapter");
    const result = await adapter.value.send(REQUEST);
    expect(result.ok && result.value.serverMs).toBe(42);
  });

  it("never reports a negative serverMs", async () => {
    const times = [500, 100];
    const now = () => times.shift() ?? 100;
    const fetch: FetchLike = async () => reply(200, "END bye", "text/plain");
    const adapter = make("https://example.test/ussd", fetch, now);
    if (!adapter.ok) throw new Error("expected adapter");
    const result = await adapter.value.send(REQUEST);
    expect(result.ok && result.value.serverMs).toBe(0);
  });

  it("maps a rejecting fetch to unreachable without leaking details", async () => {
    const thrown = "boom-private-detail";
    const fetch: FetchLike = async () => {
      throw new Error(thrown);
    };
    const adapter = make(URL_TEXT, fetch);
    if (!adapter.ok) throw new Error("expected adapter");
    const result = await adapter.value.send(REQUEST);

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("unreachable");
      const text = JSON.stringify(result.error);
      for (const secret of [URL_TEXT, "secret-host", "token=abc", thrown, "Content-Type", encodeRequest(REQUEST), "+2348000000001"]) {
        expect(text).not.toContain(secret);
      }
    }
  });

  it("maps a never-resolving fetch to timeout under fake timers", async () => {
    vi.useFakeTimers();
    const fetch: FetchLike = () => new Promise<FetchResponseLike>(() => undefined);
    const adapter = make(URL_TEXT, fetch, () => 0, 5000);
    if (!adapter.ok) throw new Error("expected adapter");
    const pending = adapter.value.send(REQUEST);
    await vi.advanceTimersByTimeAsync(5000);
    const result = await pending;

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("timeout");
      const text = JSON.stringify(result.error);
      for (const secret of [URL_TEXT, "secret-host", "token=abc", "Content-Type", encodeRequest(REQUEST), "+2348000000001"]) {
        expect(text).not.toContain(secret);
      }
    }
  });
});

// Feature: simulated-phone, Property 17: The adapter sends the encoded request and reports the response unchanged
describe("gateway adapter pass-through property", () => {
  it("sends encodeRequest(request) and reports status, contentType, body and serverMs faithfully", async () => {
    // **Validates: Requirements 7.2, 7.3, 7.6**
    const requestArb = fc.record({
      sessionId: fc.stringMatching(/^[a-z0-9-]{1,20}$/),
      serviceCode: fc.constantFrom("*919#", "*737#", "*123*4#"),
      phoneNumber: fc.integer({ min: 1, max: 99 }).map((n) => `+23480000000${String(n).padStart(2, "0")}`),
      networkCode: fc.stringMatching(/^[0-9]{6}$/),
      text: fc.array(fc.stringMatching(/^[0-9a-zA-Z]{1,6}$/), { maxLength: 5 }).map((a) => a.join("*")),
    });
    const clockArb = fc.double({ min: -1e9, max: 1e9, noNaN: true });

    await fc.assert(
      fc.asyncProperty(
        requestArb,
        fc.integer({ min: 100, max: 599 }),
        fc.string({ unit: "binary" }),
        fc.option(fc.string(), { nil: null }),
        clockArb,
        clockArb,
        async (request, status, body, contentType, before, after) => {
          const readings = [before, after];
          const now = () => readings.shift() ?? after;
          const fetch = vi.fn<FetchLike>(async () => reply(status, body, contentType));
          const adapter = make("https://example.test/ussd", fetch, now);
          if (!adapter.ok) throw new Error("expected adapter");
          const result = await adapter.value.send(request);

          expect(fetch).toHaveBeenCalledTimes(1);
          const [, init] = fetch.mock.calls[0]!;
          expect(init.method).toBe("POST");
          expect(init.headers).toEqual({ "Content-Type": "application/x-www-form-urlencoded" });
          expect(init.body).toBe(encodeRequest(request));
          expect(result.ok).toBe(true);
          if (result.ok) {
            expect(result.value.httpReply).toEqual({ status, contentType, body });
            expect(result.value.serverMs).toBe(Math.max(0, Math.round(after - before)));
          }
        },
      ),
      { numRuns: 100, seed: 17 },
    );
  });
});
