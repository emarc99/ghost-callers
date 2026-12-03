import { validatePhoneConfig } from "@ghost-callers/phone";
import { describe, expect, it } from "vitest";
import { personaPhoneConfig, validatePersona } from "./schema.js";
import { clonePersonaJson, testPersona } from "./testing/fixtures.js";

type Json = Record<string, any>;

function broken(mutate: (p: Json) => void): ReturnType<typeof validatePersona> {
  const p = clonePersonaJson();
  mutate(p);
  return validatePersona(p);
}

function fieldOf(result: ReturnType<typeof validatePersona>): string | undefined {
  if (result.ok) throw new Error("expected invalid_persona");
  expect(result.error.code).toBe("invalid_persona");
  return result.error.field;
}

describe("validatePersona", () => {
  it("accepts the fixture and returns it", () => {
    const result = validatePersona(clonePersonaJson());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.value).toEqual(testPersona);
  });

  it("rejects a non-object", () => {
    expect(fieldOf(validatePersona(null))).toBe("persona");
    expect(fieldOf(validatePersona([]))).toBe("persona");
  });

  const cases: readonly (readonly [string, (p: Json) => void])[] = [
    ["schemaVersion", (p) => (p["schemaVersion"] = 2)],
    ["id", (p) => (p["id"] = "Bad_Id")],
    ["name", (p) => (p["name"] = "")],
    ["role", (p) => (p["role"] = 5)],
    ["phoneNumber", (p) => (p["phoneNumber"] = "+2348000000100")],
    ["voice.languages", (p) => (p["voice"].languages = [])],
    ["voice.register", (p) => (p["voice"].register = "")],
    ["voice.examples", (p) => (p["voice"].examples = ["a", "b", "c", "d", "e", "f"])],
    ["voice.onRedial", (p) => (p["voice"].onRedial = "x".repeat(161))],
    ["body.network", (p) => (p["body"].network = "5G")],
    ["body.network.latencyMs", (p) => (p["body"].networkOverrides = { latencyMs: -1 })],
    ["body.network.dropProbability", (p) => (p["body"].networkOverrides = { dropProbability: 1.5 })],
    ["body.human", (p) => (p["body"].human = "fast")],
    ["body.human.readingWpm", (p) => (p["body"].human.readingWpm = 0)],
    ["body.human.keypressSeconds", (p) => (p["body"].human.keypressSeconds = -1)],
    ["body.human.largeTextMode", (p) => (p["body"].human.largeTextMode = 3)],
    ["body.human.charsPerLine", (p) => (p["body"].human.largeTextMode = { charsPerLine: 0, linesPerPage: 4, scrollSeconds: 1 })],
    ["body.protocol.gsm7Septets", (p) => (p["body"].protocol = { gsm7Septets: -5 })],
    ["lens.evidenceKinds", (p) => (p["lens"].evidenceKinds = ["over_length", "over_length"])],
    ["lens.menuDepthTolerance", (p) => (p["lens"].menuDepthTolerance = 21)],
    ["behaviour.redialOn", (p) => (p["behaviour"].redialOn = ["gone"])],
    ["behaviour.maxRedials", (p) => (p["behaviour"].maxRedials = 6)],
    ["goal.id", (p) => (p["goal"].id = "Send 5000")],
    ["goal.instruction", (p) => (p["goal"].instruction = "x".repeat(201))],
    ["goal.facts", (p) => (p["goal"].facts = { pin: 1234 })],
    ["goal.successText", (p) => (p["goal"].successText = "Sent ₦5,000")],
  ];

  it.each(cases)("names %s when that field is broken", (field, mutate) => {
    expect(fieldOf(broken(mutate))).toBe(field);
  });

  it("rejects phone numbers just outside the synthetic range", () => {
    expect(fieldOf(broken((p) => (p["phoneNumber"] = "+2348000000000")))).toBe("phoneNumber");
    expect(fieldOf(broken((p) => (p["phoneNumber"] = "+2348000000100")))).toBe("phoneNumber");
  });

  it("rejects an unknown networkOverrides key", () => {
    const field = fieldOf(broken((p) => (p["body"].networkOverrides = { name: "X" })));
    expect(field).toBe("body.networkOverrides.name");
  });

  it("rejects an unknown top-level key, naming it", () => {
    expect(fieldOf(broken((p) => (p["typoRate"] = 0.1)))).toBe("typoRate");
  });

  it("names the earlier field when two are broken", () => {
    const result = broken((p) => {
      p["goal"].id = "Bad Id";
      p["body"].human.readingWpm = 0;
    });
    expect(fieldOf(result)).toBe("body.human.readingWpm");
    const unknownAndBad = broken((p) => {
      p["typoRate"] = 1;
      p["name"] = "";
    });
    expect(fieldOf(unknownAndBad)).toBe("name");
  });

  it("never puts the broken value in the message", () => {
    const secrets: readonly [string, (p: Json) => void][] = [
      ["987654.321", (p) => (p["body"].human.readingWpm = -987654.321)],
      ["7.77", (p) => (p["body"].networkOverrides = { dropProbability: 7.77 })],
      ["+2348000000777", (p) => (p["phoneNumber"] = "+2348000000777")],
      ["secret-label", (p) => (p["body"].network = "secret-label")],
      ["typo-secret", (p) => (p["lens"].evidenceKinds = ["typo-secret"])],
    ];
    for (const [needle, mutate] of secrets) {
      const result = broken(mutate);
      expect(result.ok).toBe(false);
      if (!result.ok) expect(result.error.message).not.toContain(needle);
    }
  });
});

describe("personaPhoneConfig", () => {
  it("merges the network label with overrides", () => {
    const config = personaPhoneConfig(testPersona, { seed: 1, serviceCode: "*919#" });
    expect(config.phoneNumber).toBe("+2348000000010");
    expect(config.network.latencyMs).toBe(900);
    expect(config.network.dropProbability).toBe(0.25);
    expect(config.network.name).toBe("2G-Weak");
    expect(config.human).toEqual(testPersona.body.human);
    expect(config.protocol).toEqual(testPersona.body.protocol);
  });

  it.each([0, 4294967295])("passes validatePhoneConfig for seed %i", (seed) => {
    const result = validatePhoneConfig(personaPhoneConfig(testPersona, { seed, serviceCode: "*919#" }));
    expect(result.ok).toBe(true);
  });
});
