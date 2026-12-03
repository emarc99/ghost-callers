// Gateway_Adapter: the one module in this package that talks to a real
// network. It turns an injected fetch-like function into a `Gateway` so the
// session code never needs to know about HTTP. It is not a Core_Module file,
// so it may use real timers and AbortController.
//
// The URL comes only from `options.url`. `send` never rejects: a fetch
// failure, a timeout or any other throw becomes an error `Result`. Every error
// message is one of three fixed strings and never repeats the URL, a header,
// the body or an underlying error message. The reply is returned unchanged,
// whatever its status or body; judging it is the session's job.
//
// This module imports only @ghost-callers/protocol and Gateway types from
// ./session.js.

import { encodeRequest, err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result, UssdRequest } from "@ghost-callers/protocol";
import type { Gateway, GatewayResponse } from "./session.js";

export interface FetchResponseLike {
  readonly status: number;
  readonly headers: { get(name: string): string | null };
  text(): Promise<string>;
}

export type FetchLike = (
  url: string,
  init: { method: "POST"; headers: Record<string, string>; body: string; signal: AbortSignal },
) => Promise<FetchResponseLike>;

export interface GatewayAdapterOptions {
  readonly url: string;
  /** Injected; this is the only module that may be given a real fetch. */
  readonly fetch: FetchLike;
  /** Injected millisecond clock. */
  readonly now: () => number;
  readonly timeoutMs: number;
}

export type GatewayAdapterErrorCode = "invalid_url" | "unreachable" | "timeout";

const UNREACHABLE_MESSAGE = "The request could not reach the callback URL.";
const TIMEOUT_MESSAGE = "The request was not answered within the configured timeout.";
const INVALID_URL_MESSAGE = "The callback URL must be an absolute http or https URL.";

const isHttpUrl = (url: string): boolean => {
  try {
    const protocol = new URL(url).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
};

const TIMED_OUT: unique symbol = Symbol("timed out");

export function createGatewayAdapter(
  options: GatewayAdapterOptions,
): Result<Gateway, ErrorValue<"invalid_url">> {
  if (!isHttpUrl(options.url)) {
    return err(errorValue("invalid_url", INVALID_URL_MESSAGE, { field: "url" }));
  }
  const { url, fetch, now, timeoutMs } = options;

  const send = async (request: UssdRequest): Promise<Result<GatewayResponse, ErrorValue>> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const body = encodeRequest(request);
      const controller = new AbortController();
      const timeout = new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => {
          resolve(TIMED_OUT);
          controller.abort();
        }, timeoutMs);
      });
      const startedAtMs = now();

      const exchange = (async (): Promise<GatewayResponse> => {
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body,
          signal: controller.signal,
        });
        const contentType = response.headers.get("Content-Type");
        const text = await response.text();
        return {
          httpReply: { status: response.status, contentType, body: text },
          serverMs: Math.max(0, Math.round(now() - startedAtMs)),
        };
      })();
      // If the timeout wins, the exchange may reject later; keep that quiet.
      exchange.catch(() => undefined);

      const winner = await Promise.race([exchange, timeout]);
      if (winner === TIMED_OUT) {
        return err(errorValue("timeout", TIMEOUT_MESSAGE));
      }
      return ok(winner);
    } catch {
      return err(errorValue("unreachable", UNREACHABLE_MESSAGE));
    } finally {
      if (timer !== undefined) clearTimeout(timer);
    }
  };

  return ok({ send });
}
