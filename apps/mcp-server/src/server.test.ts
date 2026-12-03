import { describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createGhostCallersServer } from "./tools.js";
import { makeDeps } from "./testing/fixtures.js";
import type { ServerDeps } from "./deps.js";

async function connect(deps: ServerDeps): Promise<Client> {
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const server = createGhostCallersServer(deps);
  const client = new Client({ name: "test-client", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

function textOf(result: unknown): string {
  const content = (result as { content?: { type: string; text?: string }[] }).content ?? [];
  return content.map((item) => item.text ?? "").join("");
}

describe("ghost_callers MCP server over an in-memory transport", () => {
  it("lists exactly list_callers, haunt and get_report with descriptions and schemas", async () => {
    const client = await connect(makeDeps());
    const { tools } = await client.listTools();

    expect(tools.map((tool) => tool.name).sort()).toEqual(["get_report", "haunt", "list_callers"]);
    for (const tool of tools) {
      expect(tool.name).toMatch(/^[a-zA-Z][a-zA-Z0-9_]*$/);
      // "ghost_callers" prefix plus one separator plus the tool name.
      expect("ghost_callers".length + 1 + tool.name.length).toBeLessThan(64);
      expect((tool.description ?? "").length).toBeGreaterThan(0);
      expect(tool.inputSchema.type).toBe("object");
    }

    const haunt = tools.find((tool) => tool.name === "haunt");
    expect(haunt?.inputSchema.required).toEqual(expect.arrayContaining(["caller", "url"]));
    expect(Object.keys(haunt?.inputSchema.properties ?? {})).toEqual(
      expect.arrayContaining(["caller", "url", "ledgerUrl", "seed", "serviceCode", "save"]),
    );
    await client.close();
  });

  it("returns internal_error for a throwing handler and keeps serving", async () => {
    const client = await connect(
      makeDeps({
        loadPersonas: () => {
          throw new Error("boom");
        },
      }),
    );

    const failed = await client.callTool({ name: "list_callers", arguments: {} });
    expect(failed.isError).toBe(true);
    expect(textOf(failed)).toBe("internal_error: The tool failed unexpectedly.");

    const later = await client.callTool({ name: "get_report", arguments: {} });
    expect(later.isError).toBe(true);
    expect(textOf(later)).toContain("no_report");
    await client.close();
  });
});
