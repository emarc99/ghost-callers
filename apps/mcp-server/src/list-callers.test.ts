import { describe, expect, it } from "vitest";
import { personaPhoneConfig } from "@ghost-callers/callers";
import { loadPersonas } from "@ghost-callers/callers/personas";
import { listCallers } from "./handlers.js";
import type { CallerSummary } from "./handlers.js";
import type { ServerDeps } from "./deps.js";
import { makeDeps } from "./testing/fixtures.js";

const textOf = (result: Awaited<ReturnType<typeof listCallers>>): string => {
  const item = result.content[0];
  return item !== undefined && item.type === "text" ? item.text : "";
};

describe("list_callers", () => {
  it("returns one summary per shipped persona in loader order", async () => {
    const deps = makeDeps();
    const result = await listCallers(deps);
    expect(result.isError).toBeFalsy();
    const summaries = JSON.parse(textOf(result)) as CallerSummary[];
    expect(summaries.map((s) => s.id)).toEqual(["chidi", "mama-ngozi", "musa"]);

    const loaded = await loadPersonas();
    if (!loaded.ok) throw new Error("personas must load");
    for (const [index, persona] of loaded.value.entries()) {
      const summary = summaries[index];
      expect(summary).toBeDefined();
      if (summary === undefined) continue;
      const phone = personaPhoneConfig(persona, { seed: 1, serviceCode: "*919#" });
      expect(summary).toEqual({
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
        phoneConfig: JSON.parse(
          JSON.stringify({ network: phone.network, human: phone.human, protocol: phone.protocol }),
        ),
      });
    }
  });

  it("never exposes goal facts or the persona PIN", async () => {
    const text = textOf(await listCallers(makeDeps()));
    expect(text).not.toContain('"facts"');
    expect(text).not.toContain("1234");
  });

  it("returns personas_unavailable when the loader fails", async () => {
    const failing = (async () => ({
      ok: false,
      error: { error: { code: "persona_dir_missing" } },
    })) as unknown as ServerDeps["loadPersonas"];
    const result = await listCallers(makeDeps({ loadPersonas: failing }));
    expect(result.isError).toBe(true);
    const text = textOf(result);
    expect(text.startsWith("personas_unavailable:")).toBe(true);
    expect(text).toContain("persona_dir_missing");
  });
});
