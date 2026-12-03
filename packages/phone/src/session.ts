import {
  checkReplyDeadline,
  checkSessionLifetime,
  detectWayBack,
  err,
  errorValue,
  measureScreen,
  ok,
  serializeText,
  validateResponse,
} from "@ghost-callers/protocol";
import type {
  ErrorValue,
  HttpReply,
  ReplyKind,
  Result,
  ScreenMeasurement,
  TextSerializeErrorCode,
  UssdRequest,
  WayBack,
} from "@ghost-callers/protocol";
import { validatePhoneConfig } from "./config.js";
import type { PhoneConfig, PhoneConfigErrorCode, ValidatedPhoneConfig } from "./config.js";
import { readTypeTime } from "./human.js";
import { computeDropped, computeNetworkMs } from "./network.js";
import { nextDraw } from "./prng.js";
import type { Prng } from "./prng.js";

export type SessionStatus = "open" | "ended" | "dropped" | "expired" | "failed";

export interface SessionState {
  readonly config: ValidatedPhoneConfig;
  readonly prng: Prng;
  readonly sessionId: string;
  /** Inputs sent so far in the current session. */
  readonly inputs: readonly string[];
  readonly redialCount: number;
  readonly elapsedSessionMs: number;
  readonly lastScreenText: string;
  readonly status: SessionStatus;
  /** Steps taken in the current session so far. */
  readonly stepsInSession: number;
  /** Steps taken across the whole run so far. */
  readonly totalSteps: number;
}

export interface StepRecord {
  readonly stepIndex: number;
  readonly sessionId: string;
  readonly input: string;
  readonly screenText: string;
  readonly replyKind: ReplyKind | null;
  readonly screen: ScreenMeasurement;
  readonly serverMs: number;
  readonly networkMs: number;
  readonly simulatedReadTypeMs: number;
  readonly elapsedSessionMs: number;
  readonly replyLate: boolean;
  readonly dropped: boolean;
  readonly wayBack: WayBack;
  readonly menuDepth: number;
  readonly redialCount: number;
  readonly status: SessionStatus;
  readonly error?: ErrorValue;
}

export interface GatewayResponse {
  readonly httpReply: HttpReply;
  readonly serverMs: number;
}

export interface Gateway {
  send(request: UssdRequest): Promise<Result<GatewayResponse, ErrorValue>>;
}

export interface StepOutcome {
  readonly state: SessionState;
  readonly record: StepRecord;
}

export type SessionErrorCode =
  | PhoneConfigErrorCode
  | TextSerializeErrorCode
  | "session_closed";

type StepKind = "dial" | "sendInput" | "redial";

function initialState(config: ValidatedPhoneConfig): SessionState {
  return {
    config,
    prng: config.prng,
    sessionId: `sid-${config.seed}-0`,
    inputs: [],
    redialCount: 0,
    elapsedSessionMs: 0,
    lastScreenText: "",
    status: "open",
    stepsInSession: 0,
    totalSteps: 0,
  };
}

async function safeSend(
  gateway: Gateway,
  request: UssdRequest,
): Promise<Result<GatewayResponse, ErrorValue>> {
  try {
    const result = await gateway.send(request);
    if (!result.ok) return err(result.error);
    return ok(result.value);
  } catch {
    return err(errorValue("gateway_error", "The gateway failed to answer the request."));
  }
}

async function runStep(
  state: SessionState,
  kind: StepKind,
  input: string,
  gateway: Gateway,
): Promise<Result<StepOutcome, ErrorValue<SessionErrorCode>>> {
  const { config } = state;
  const { protocolConfig } = config;

  // Step 1: guard clauses.
  let nextInputs: readonly string[] = [];
  let text = "";
  if (kind === "sendInput") {
    if (state.status !== "open") {
      return err(errorValue("session_closed", "The session is closed."));
    }
    nextInputs = [...state.inputs, input];
    const serialized = serializeText(nextInputs);
    if (!serialized.ok) return err(serialized.error);
    text = serialized.value;
  }

  // Step 2: session id and per-session bases.
  const redialCount = kind === "redial" ? state.redialCount + 1 : state.redialCount;
  const sessionId = kind === "sendInput" ? state.sessionId : `sid-${config.seed}-${redialCount}`;
  const previousElapsedMs = kind === "sendInput" ? state.elapsedSessionMs : 0;
  const previousSteps = kind === "sendInput" ? state.stepsInSession : 0;
  const baseLastScreenText = kind === "sendInput" ? state.lastScreenText : "";
  const baseInputs: readonly string[] = kind === "sendInput" ? state.inputs : [];
  const stepIndex = state.totalSteps;
  const menuDepth = previousSteps + 1;

  // Step 3: simulated reading and typing time.
  const simulatedReadTypeMs =
    kind === "sendInput" ? readTypeTime(state.lastScreenText, input, config.human) : 0;

  const finish = (f: {
    readonly status: SessionStatus;
    readonly prng: Prng;
    readonly screenText: string;
    readonly replyKind: ReplyKind | null;
    readonly serverMs: number;
    readonly networkMs: number;
    readonly elapsedSessionMs: number;
    readonly dropped: boolean;
    readonly inputs: readonly string[];
    readonly lastScreenText: string;
    readonly error?: ErrorValue;
  }): Result<StepOutcome, ErrorValue<SessionErrorCode>> => {
    // Step 8: uniform record fields.
    const replyLate = checkReplyDeadline(f.serverMs, protocolConfig);
    const base = {
      stepIndex,
      sessionId,
      input,
      screenText: f.screenText,
      replyKind: f.replyKind,
      screen: measureScreen(f.screenText, protocolConfig),
      serverMs: f.serverMs,
      networkMs: f.networkMs,
      simulatedReadTypeMs,
      elapsedSessionMs: f.elapsedSessionMs,
      replyLate: replyLate.ok ? replyLate.value.late : false,
      dropped: f.dropped,
      wayBack: detectWayBack(f.screenText),
      menuDepth,
      redialCount,
      status: f.status,
    };
    const record: StepRecord =
      f.status === "failed" && f.error !== undefined ? { ...base, error: f.error } : base;
    const nextState: SessionState = {
      config,
      prng: f.prng,
      sessionId,
      inputs: f.inputs,
      redialCount,
      elapsedSessionMs: f.elapsedSessionMs,
      lastScreenText: f.lastScreenText,
      status: f.status,
      stepsInSession: menuDepth,
      totalSteps: stepIndex + 1,
    };
    return ok({ state: nextState, record });
  };

  // Step 4: pre-send expiry. No draws, no gateway call.
  const prospective = previousElapsedMs + simulatedReadTypeMs;
  if (prospective > protocolConfig.sessionLifetimeMs) {
    return finish({
      status: "expired",
      prng: state.prng,
      screenText: "",
      replyKind: null,
      serverMs: 0,
      networkMs: 0,
      elapsedSessionMs: prospective,
      dropped: false,
      inputs: baseInputs,
      lastScreenText: baseLastScreenText,
    });
  }

  // Step 5: two draws in fixed order.
  const first = nextDraw(state.prng);
  const networkMs = computeNetworkMs(config.network, first.draw);
  const second = nextDraw(first.next);
  const dropped = computeDropped(config.network, second.draw);

  // Step 6: build and send.
  const request: UssdRequest = {
    sessionId,
    serviceCode: config.serviceCode,
    phoneNumber: config.phoneNumber,
    networkCode: config.network.networkCode,
    text,
  };
  const sent = await safeSend(gateway, request);

  // Step 7a: pick serverMs.
  let serverMs = 0;
  let gatewayError: ErrorValue | undefined;
  if (!dropped) {
    if (!sent.ok) {
      gatewayError = sent.error;
    } else {
      const duration = checkReplyDeadline(sent.value.serverMs, protocolConfig);
      if (duration.ok) serverMs = sent.value.serverMs;
      else gatewayError = duration.error;
    }
  }

  // Step 7b: advance the clock once.
  const elapsedSessionMs = previousElapsedMs + simulatedReadTypeMs + networkMs + serverMs;
  const common = { prng: second.next, networkMs, serverMs, elapsedSessionMs, dropped };

  // Step 7c: status mapping.
  if (dropped) {
    return finish({
      ...common,
      status: "dropped",
      screenText: "",
      replyKind: null,
      inputs: baseInputs,
      lastScreenText: baseLastScreenText,
    });
  }
  if (sent.ok && gatewayError === undefined) {
    const validated = validateResponse(sent.value.httpReply);
    if (validated.ok) {
      const reply = validated.value;
      const lifetime = checkSessionLifetime(elapsedSessionMs, protocolConfig);
      const expired = lifetime.ok && lifetime.value.expired;
      const status: SessionStatus = expired ? "expired" : reply.kind === "END" ? "ended" : "open";
      return finish({
        ...common,
        status,
        screenText: reply.screenText,
        replyKind: reply.kind,
        inputs: status === "open" ? nextInputs : baseInputs,
        lastScreenText: status === "open" ? reply.screenText : baseLastScreenText,
      });
    }
    gatewayError = validated.error;
  }
  return finish({
    ...common,
    status: "failed",
    screenText: "",
    replyKind: null,
    inputs: baseInputs,
    lastScreenText: baseLastScreenText,
    error: gatewayError ?? errorValue("gateway_error", "The gateway failed to answer the request."),
  });
}

/** Validates the config and sends the first (empty-text) request. */
export async function dial(
  config: PhoneConfig,
  gateway: Gateway,
): Promise<Result<StepOutcome, ErrorValue<SessionErrorCode>>> {
  const validated = validatePhoneConfig(config);
  if (!validated.ok) return err(validated.error);
  return runStep(initialState(validated.value), "dial", "", gateway);
}

/** Sends one more input in an open session, or rejects without changing `state`. */
export function sendInput(
  state: SessionState,
  input: string,
  gateway: Gateway,
): Promise<Result<StepOutcome, ErrorValue<SessionErrorCode>>> {
  return runStep(state, "sendInput", input, gateway);
}

/** Starts a brand-new session: new sessionId, empty text, clock reset, redialCount + 1. */
export function redial(
  state: SessionState,
  gateway: Gateway,
): Promise<Result<StepOutcome, ErrorValue<SessionErrorCode>>> {
  return runStep(state, "redial", "", gateway);
}
