import { afterEach, describe, expect, it, vi } from "vitest";
import type { FetchLike, LlmConfig } from "./openai.js";
import { createOpenAiCompatibleClient, llmConfigFromEnv } from "./openai.js";

const FAKE_KEY = "sk-fake-key-123456";
const BASE = "https://llm.example.test/v1";

const request = {
  messages: [
    { role: "system", content: "You are a caller." },
    { role: "user", content: "Screen: secret-body-text" },
  ],
  temperature: 0.2,
  maxTokens: 200,
} as const;

const config = (over: Partial<LlmConfig> = {}): LlmConfig => ({
  baseUrl: BASE,
  model: "test-model",
  apiKey: FAKE_KEY,
  timeoutMs: 1000,
  ...over,
});

interface Call {
  url: string;
  init: Parameters<FetchLike>[1];
}

function recordingFetch(
  reply: () => Promise<{ status: number; json(): Promise<unknown> }>,
): { fetch: FetchLike; calls: Call[] } {
  const calls: Call[] = [];
  const fetch: FetchLike = (url, init) => {
    calls.push({ url, init });
    return reply();
  };
  return { fetch, calls };
}

const okReply = (content: string) => async () => ({
  status: 200,
  json: async () => ({ choices: [{ message: { content } }] }),
});

function assertNoLeak(message: string): void {
  expect(message).not.toContain(FAKE_KEY);
  expect(message).not.toContain("llm.example.test");
  expect(message).not.toContain("secret-body-text");
  expect(message).not.toContain("test-model");
}

afterEach(() => {
  vi.useRealTimers();
});

describe("createOpenAiCompatibleClient", () => {
  it("joins the URL with and without a trailing slash", async () => {
    for (const baseUrl of [BASE, `${BASE}/`]) {
      const { fetch, calls } = recordingFetch(okReply("hi"));
      const result = await createOpenAiCompatibleClient(config({ baseUrl }), { fetch }).complete(request);
      expect(result.ok).toBe(true);
      expect(calls[0]?.url).toBe(`${BASE}/chat/completions`);
    }
  });

  it("sends the exact body shape and returns the content", async () => {
    const { fetch, calls } = recordingFetch(okReply("hello"));
    const result = await createOpenAiCompatibleClient(config(), { fetch }).complete(request);
    expect(result).toEqual({ ok: true, value: { text: "hello" } });
    const call = calls[0];
    expect(call?.init.method).toBe("POST");
    expect(call?.init.headers["Content-Type"]).toBe("application/json");
    expect(JSON.parse(call?.init.body ?? "{}")).toEqual({
      model: "test-model",
      messages: request.messages,
      temperature: 0.2,
      max_tokens: 200,
      stream: false,
    });
  });

  it("sends Authorization only for a non-empty key", async () => {
    const withKey = recordingFetch(okReply("a"));
    await createOpenAiCompatibleClient(config(), { fetch: withKey.fetch }).complete(request);
    expect(withKey.calls[0]?.init.headers["Authorization"]).toBe(`Bearer ${FAKE_KEY}`);

    for (const apiKey of [undefined, ""]) {
      const { apiKey: _drop, ...rest } = config();
      const noKey = recordingFetch(okReply("a"));
      await createOpenAiCompatibleClient(
        apiKey === undefined ? rest : { ...rest, apiKey },
        { fetch: noKey.fetch },
      ).complete(request);
      expect(noKey.calls[0]?.init.headers).not.toHaveProperty("Authorization");
    }
  });

  it("holds no key in the serialized client", () => {
    const { fetch } = recordingFetch(okReply("a"));
    const client = createOpenAiCompatibleClient(config(), { fetch });
    expect(JSON.stringify(client)).not.toContain(FAKE_KEY);
    expect(Object.keys(client)).toEqual(["complete"]);
  });

  it("maps a 500 to llm_http_error", async () => {
    const { fetch } = recordingFetch(async () => ({ status: 500, json: async () => ({}) }));
    const result = await createOpenAiCompatibleClient(config(), { fetch }).complete(request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("llm_http_error");
      assertNoLeak(result.error.message);
    }
  });

  it("maps a rejecting fetch to llm_unreachable", async () => {
    const { fetch } = recordingFetch(async () => {
      throw new Error(`connect failed ${FAKE_KEY} ${BASE}`);
    });
    const result = await createOpenAiCompatibleClient(config(), { fetch }).complete(request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("llm_unreachable");
      assertNoLeak(result.error.message);
    }
  });

  it("maps a never-resolving fetch to llm_timeout", async () => {
    vi.useFakeTimers();
    const { fetch } = recordingFetch(() => new Promise(() => undefined));
    const pending = createOpenAiCompatibleClient(config({ timeoutMs: 5000 }), { fetch }).complete(request);
    await vi.advanceTimersByTimeAsync(5000);
    const result = await pending;
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("llm_timeout");
      assertNoLeak(result.error.message);
    }
  });

  it("maps bodies without content to llm_bad_response", async () => {
    const bodies: unknown[] = [
      {},
      { choices: [] },
      { choices: [{ message: {} }] },
      { choices: [{ message: { content: 42 } }] },
      "text",
      null,
    ];
    for (const body of bodies) {
      const { fetch } = recordingFetch(async () => ({ status: 200, json: async () => body }));
      const result = await createOpenAiCompatibleClient(config(), { fetch }).complete(request);
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("llm_bad_response");
        assertNoLeak(result.error.message);
      }
    }
  });

  it("maps an unparsable body to llm_bad_response", async () => {
    const { fetch } = recordingFetch(async () => ({
      status: 200,
      json: async () => {
        throw new SyntaxError(`bad json ${FAKE_KEY}`);
      },
    }));
    const result = await createOpenAiCompatibleClient(config(), { fetch }).complete(request);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("llm_bad_response");
      assertNoLeak(result.error.message);
    }
  });
});

describe("llmConfigFromEnv", () => {
  const full = {
    GHOST_LLM_BASE_URL: BASE,
    GHOST_LLM_MODEL: "test-model",
    GHOST_LLM_API_KEY: FAKE_KEY,
    GHOST_LLM_TIMEOUT_MS: "2500",
  };

  it("reads a full env", () => {
    expect(llmConfigFromEnv(full)).toEqual({
      ok: true,
      value: { baseUrl: BASE, model: "test-model", apiKey: FAKE_KEY, timeoutMs: 2500 },
    });
  });

  it("defaults the timeout to 60000 and omits an empty key", () => {
    const result = llmConfigFromEnv({ ...full, GHOST_LLM_TIMEOUT_MS: "", GHOST_LLM_API_KEY: "" });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.timeoutMs).toBe(60000);
      expect(result.value.apiKey).toBeUndefined();
    }
  });

  it("names a missing variable", () => {
    for (const name of ["GHOST_LLM_BASE_URL", "GHOST_LLM_MODEL"]) {
      const result = llmConfigFromEnv({ ...full, [name]: undefined });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("missing_llm_env");
        expect(result.error.field).toBe(name);
      }
    }
  });

  it("names an invalid variable and never echoes its value", () => {
    const cases: Array<[string, string]> = [
      ["GHOST_LLM_BASE_URL", "not a url secret-value"],
      ["GHOST_LLM_TIMEOUT_MS", "abc-secret-value"],
      ["GHOST_LLM_TIMEOUT_MS", "0"],
    ];
    for (const [name, value] of cases) {
      const result = llmConfigFromEnv({ ...full, [name]: value });
      expect(result.ok).toBe(false);
      if (!result.ok) {
        expect(result.error.code).toBe("invalid_llm_env");
        expect(result.error.field).toBe(name);
        expect(result.error.message).not.toContain(value);
        expect(result.error.message).not.toContain(FAKE_KEY);
      }
    }
  });
});
