import type { ErrorValue, Result } from "@ghost-callers/protocol";

/** One message in a chat request. */
export interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

export interface LlmRequest {
  readonly messages: readonly ChatMessage[];
  readonly temperature: number;
  readonly maxTokens: number;
}

export interface LlmResponse {
  readonly text: string;
}

export type LlmErrorCode = "llm_unreachable" | "llm_timeout" | "llm_http_error" | "llm_bad_response";

/** Anything that answers a chat request. Tests use a stub; the CLI uses the OpenAI-compatible client. */
export interface LlmClient {
  complete(request: LlmRequest): Promise<Result<LlmResponse, ErrorValue<LlmErrorCode>>>;
}
