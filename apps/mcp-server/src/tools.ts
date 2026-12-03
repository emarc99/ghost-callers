import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import type { ServerDeps } from "./deps.js";
import { getReport, haunt, listCallers } from "./handlers.js";
import { errorResult } from "./result.js";

export const hauntInputShape = {
  caller: z.string().describe("Caller id from list_callers, e.g. mama-ngozi."),
  url: z.string().describe("USSD callback URL of the service to haunt."),
  ledgerUrl: z
    .string()
    .optional()
    .describe("Optional test-ledger URL, read before and after the visit to measure double charges."),
  seed: z
    .number()
    .int()
    .min(0)
    .max(4294967295)
    .optional()
    .describe("Optional seed for the simulated network. Defaults to 1."),
  serviceCode: z.string().optional().describe("USSD service code to dial. Defaults to *919#."),
  save: z
    .boolean()
    .optional()
    .describe("Write the full report to temp/runs/latest.json. Defaults to false."),
};

async function guarded(run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch {
    return errorResult("internal_error", "The tool failed unexpectedly.");
  }
}

export function createGhostCallersServer(deps: ServerDeps): McpServer {
  const server = new McpServer({ name: "ghost_callers", version: "0.0.0" });

  server.registerTool(
    "list_callers",
    {
      description:
        "List the shipped Ghost Callers personas with their phones, networks, goals and the evidence kinds they care about.",
      inputSchema: {},
    },
    () => guarded(() => listCallers(deps)),
  );

  server.registerTool(
    "haunt",
    {
      description:
        "Send one caller to a USSD callback URL to complete its task. Returns a summary with proven hauntings (each with a receipt) and unproven whispers.",
      inputSchema: hauntInputShape,
    },
    (input) => guarded(() => haunt(input, deps)),
  );

  server.registerTool(
    "get_report",
    {
      description: "Return the full run report of the latest haunt.",
      inputSchema: {},
    },
    () => guarded(() => getReport(deps)),
  );

  return server;
}
