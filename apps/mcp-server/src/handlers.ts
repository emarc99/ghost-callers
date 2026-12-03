import { createOpenAiCompatibleClient, llmConfigFromEnv } from "@ghost-callers/callers/openai";
import { personaPhoneConfig } from "@ghost-callers/callers";
import type { Persona } from "@ghost-callers/callers";
import { validatePhoneConfig } from "@ghost-callers/phone";
import type { PhoneConfig } from "@ghost-callers/phone";
import { createGatewayAdapter } from "@ghost-callers/phone/gateway";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import type { RunReport } from "@ghost-callers/report";
import { RUNS_FILE } from "./deps.js";
import type { ServerDeps } from "./deps.js";
import { GATEWAY_TIMEOUT_MS, runHauntPipeline, runTarget } from "./pipeline.js";
import { buildHauntSummary, errorResult, fromErrorValue, jsonResult } from "./result.js";

export interface CallerSummary {
  id: string;
  name: string;
  role: string;
  phoneNumber: string;
  languages: readonly string[];
  network: string;
  evidenceKinds: readonly string[];
  menuDepthTolerance: number;
  redialOn: readonly string[];
  maxRedials: number;
  goalId: string;
  goalInstruction: string;
  phoneConfig: {
    network: PhoneConfig["network"];
    human: PhoneConfig["human"];
    protocol: PhoneConfig["protocol"] | undefined;
  };
}

/** Field-by-field projection: goal.facts (and its PIN) is deliberately never copied. */
function summarizePersona(persona: Persona): CallerSummary {
  const phone = personaPhoneConfig(persona, { seed: 1, serviceCode: "*919#" });
  return {
    id: persona.id,
    name: persona.name,
    role: persona.role,
    phoneNumber: persona.phoneNumber,
    languages: persona.voice.languages,
    network: persona.body.network,
    evidenceKinds: persona.lens.evidenceKinds,
    menuDepthTolerance: persona.lens.menuDepthTolerance,
    redialOn: persona.behaviour.redialOn,
    maxRedials: persona.behaviour.maxRedials,
    goalId: persona.goal.id,
    goalInstruction: persona.goal.instruction,
    phoneConfig: {
      network: phone.network,
      human: phone.human,
      protocol: phone.protocol,
    },
  };
}

export async function listCallers(deps: ServerDeps): Promise<CallToolResult> {
  const loaded = await deps.loadPersonas();
  if (!loaded.ok) {
    return errorResult(
      "personas_unavailable",
      `The callers could not be loaded (${loaded.error.error.code}).`,
    );
  }
  return jsonResult(loaded.value.map(summarizePersona));
}

const NO_REPORT_MESSAGE = "No haunt has produced a report yet. Call haunt first.";

export async function getReport(deps: ServerDeps): Promise<CallToolResult> {
  if (deps.store.latest) return jsonResult(deps.store.latest);
  try {
    const parsed: unknown = JSON.parse(await deps.readFile(RUNS_FILE));
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      !Array.isArray(parsed) &&
      (parsed as { schemaVersion?: unknown }).schemaVersion === 1
    ) {
      return jsonResult(parsed);
    }
  } catch {
    // fall through to no_report
  }
  return errorResult("no_report", NO_REPORT_MESSAGE);
}

export async function saveReport(
  report: RunReport,
  deps: ServerDeps,
): Promise<"saved" | "failed"> {
  try {
    await deps.writeFile(RUNS_FILE, JSON.stringify(report, null, 2) + "\n");
    return "saved";
  } catch {
    return "failed";
  }
}

export interface HauntInput {
  readonly caller: string;
  readonly url: string;
  readonly ledgerUrl?: string | undefined;
  readonly seed?: number | undefined;
  readonly serviceCode?: string | undefined;
  readonly save?: boolean | undefined;
}

function isAbsoluteHttpUrl(value: string): boolean {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch {
    return false;
  }
}

export async function haunt(input: HauntInput, deps: ServerDeps): Promise<CallToolResult> {
  const seed = input.seed ?? 1;
  const serviceCode = input.serviceCode ?? "*919#";
  const save = input.save ?? false;
  const ledgerUrl = input.ledgerUrl ?? null;

  if (!Number.isInteger(seed) || seed < 0 || seed > 4294967295) {
    return errorResult("invalid_input", "seed must be an integer from 0 to 4294967295.", "seed");
  }
  if (ledgerUrl !== null && !isAbsoluteHttpUrl(ledgerUrl)) {
    return errorResult("invalid_input", "ledgerUrl must be an absolute http or https URL.", "ledgerUrl");
  }

  const llm = llmConfigFromEnv(deps.env);
  if (!llm.ok) return fromErrorValue(llm.error);

  const loaded = await deps.loadPersonas();
  if (!loaded.ok) {
    return errorResult(
      "personas_unavailable",
      `The callers could not be loaded (${loaded.error.error.code}).`,
    );
  }
  const persona = loaded.value.find((p) => p.id === input.caller);
  if (persona === undefined) {
    return errorResult(
      "unknown_caller",
      `Unknown caller. Available callers: ${loaded.value.map((p) => p.id).join(", ")}.`,
    );
  }

  const phoneConfig = personaPhoneConfig(persona, { seed, serviceCode });
  const validated = validatePhoneConfig(phoneConfig);
  if (!validated.ok) return fromErrorValue(validated.error);

  const gateway = createGatewayAdapter({
    url: input.url,
    fetch: deps.fetch,
    now: deps.now,
    timeoutMs: GATEWAY_TIMEOUT_MS,
  });
  if (!gateway.ok) return errorResult(gateway.error.code, gateway.error.message);

  if (deps.store.running) {
    return errorResult("haunt_busy", "A haunt is already running. Wait for it to finish.");
  }
  deps.store.running = true;
  try {
    const client = createOpenAiCompatibleClient(llm.value, { fetch: deps.fetch });
    const result = await runHauntPipeline({
      persona,
      phoneConfig,
      gateway: gateway.value,
      llm: client,
      target: runTarget(input.url, serviceCode),
      ledgerUrl,
      fetch: deps.fetch,
    });
    if (!result.ok) return errorResult(result.code, result.message);
    deps.store.latest = result.report;
    const saved = save ? await saveReport(result.report, deps) : "not_requested";
    return jsonResult(
      buildHauntSummary(result.report, { ledgerMeasured: result.ledgerMeasured, saved }),
    );
  } finally {
    deps.store.running = false;
  }
}