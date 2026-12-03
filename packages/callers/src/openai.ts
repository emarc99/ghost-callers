import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import type { LlmClient, LlmErrorCode, LlmRequest, LlmResponse } from "./llm.js";

export interface LlmConfig {
  readonly baseUrl: string;
  readonly model: string;
  readonly apiKey?: string;
  readonly timeoutMs: number;
}

/** The only place the environment variable names are written. */
export const LLM_ENV = {
  baseUrl: "GHOST_LLM_BASE_URL",
  model: "GHOST_LLM_MODEL",
  apiKey: "GHOST_LLM_API_KEY",
  timeoutMs: "GHOST_LLM_TIMEOUT_MS",
} as const;

export type LlmEnvErrorCode = "missing_llm_env" | "invalid_llm_env";

export const DEFAULT_LLM_TIMEOUT_MS = 60000;

type Env = Readonly<Record<string, string | undefined>>;

const missing = (field: string) =>
  err(errorValue("missing_llm_env", "A required LLM environment variable is not set.", { field }));
const invalid = (field: string) =>
  err(errorValue("invalid_llm_env", "An LLM environment variable has an invalid value.", { field }));

function isHttpUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Reads the LLM config from the passed env object only. Never echoes a value in an error. */
export function llmConfigFromEnv(env: Env): Result<LlmConfig, ErrorValue<LlmEnvErrorCode>> {
  const baseUrl = env[LLM_ENV.baseUrl];
  if (baseUrl === undefined || baseUrl === "") return missing(LLM_ENV.baseUrl);
  const model = env[LLM_ENV.model];
  if (model === undefined || model === "") return missing(LLM_ENV.model);
  if (!isHttpUrl(baseUrl)) return invalid(LLM_ENV.baseUrl);

  const rawTimeout = env[LLM_ENV.timeoutMs];
  let timeoutMs = DEFAULT_LLM_TIMEOUT_MS;
  if (rawTimeout !== undefined && rawTimeout !== "") {
    const parsed = /^\d+$/.test(rawTimeout) ? Number(rawTimeout) : Number.NaN;
    if (!Number.isSafeInteger(parsed) || parsed <= 0) return invalid(LLM_ENV.timeoutMs);
    timeoutMs = parsed;
  }

  const apiKey = env[LLM_ENV.apiKey];
  return ok({
    baseUrl,
    model,
    ...(apiKey !== undefined && apiKey !== "" ? { apiKey } : {}),
    timeoutMs,
  });
}

/** The slice of `fetch` the client needs. */
export type FetchLike = (
  url: string,
  init: {
    readonly method: "POST";
    readonly headers: Record<string, string>;
    readonly body: string;
    readonly signal: AbortSignal;
  },
) => Promise<{ readonly status: number; json(): Promise<unknown> }>;

const trimTrailingSlash = (url: string): string => url.replace(/\/+$/, "");

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

function readContent(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const choices = body["choices"];
  if (!Array.isArray(choices)) return undefined;
  const first: unknown = choices[0];
  if (!isRecord(first)) return undefined;
  const message = first["message"];
  if (!isRecord(message)) return undefined;
  const content = message["content"];
  return typeof content === "string" ? content : undefined;
}

type Outcome = Result<LlmResponse, ErrorValue<LlmErrorCode>>;

export function createOpenAiCompatibleClient(
  config: LlmConfig,
  deps: { readonly fetch: FetchLike },
): LlmClient {
  // Copied into the closure; the returned object exposes only `complete`.
  const apiKey = config.apiKey;
  const baseUrl = trimTrailingSlash(config.baseUrl);
  const model = config.model;
  const timeoutMs = config.timeoutMs;

  return {
    async complete(request: LlmRequest): Promise<Outcome> {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const headers: Record<string, string> = { "Content-Type": "application/json" };
        if (apiKey !== undefined && apiKey !== "") headers["Authorization"] = `Bearer ${apiKey}`;

        // A fetch that ignores the signal must still end at the deadline.
        const aborted = new Promise<never>((_, reject) => {
          controller.signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true });
        });
        aborted.catch(() => undefined);

        let response: Awaited<ReturnType<FetchLike>>;
        try {
          response = await Promise.race([
            deps.fetch(`${baseUrl}/chat/completions`, {
              method: "POST",
              headers,
              signal: controller.signal,
              body: JSON.stringify({
                model,
                messages: request.messages,
                temperature: request.temperature,
                max_tokens: request.maxTokens,
                stream: false,
              }),
            }),
            aborted,
          ]);
        } catch {
          return err(
            controller.signal.aborted
              ? errorValue("llm_timeout", "The LLM endpoint did not answer in time.")
              : errorValue("llm_unreachable", "The LLM endpoint could not be reached."),
          );
        }

        if (response.status < 200 || response.status > 299) {
          return err(errorValue("llm_http_error", "The LLM endpoint returned an error status."));
        }
        let body: unknown;
        try {
          body = await response.json();
        } catch {
          return err(errorValue("llm_bad_response", "The LLM endpoint returned an unreadable body."));
        }
        const content = readContent(body);
        return content === undefined
          ? err(errorValue("llm_bad_response", "The LLM endpoint returned no message content."))
          : ok({ text: content });
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
