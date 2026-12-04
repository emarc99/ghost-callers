// The display and monospace fonts are self-hosted exactly like VT323: their @fontsource CSS
// loads local files only, each weight main.tsx imports is on the runtime allow-list, and the
// licence shipped next to OFL.txt is a verbatim copy of the package's own LICENSE.
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { RUNTIME_ALLOWED } from "./plugins.js";

const requireFromWeb = createRequire(import.meta.url);
const FONTS_DIR = fileURLToPath(new URL("../src/assets/fonts/", import.meta.url));
const MAIN = readFileSync(fileURLToPath(new URL("../src/main.tsx", import.meta.url)), "utf8");
const normalize = (value: string): string => value.replace(/\r\n/g, "\n");

const FONTS = [
  { pkg: "@fontsource/space-grotesk", family: "Space Grotesk", weights: ["500", "700"], licence: "space-grotesk-OFL.txt" },
  { pkg: "@fontsource/jetbrains-mono", family: "JetBrains Mono", weights: ["400", "600", "700"], licence: "mono-OFL.txt" },
] as const;

describe.each(FONTS)("the self-hosted $family font", ({ pkg, family, weights, licence }) => {
  it("ships its licence as a verbatim copy of the package LICENSE", () => {
    const original = normalize(readFileSync(requireFromWeb.resolve(`${pkg}/LICENSE`), "utf8"));
    const copy = normalize(readFileSync(path.join(FONTS_DIR, licence), "utf8"));
    expect(copy).toBe(original);
    expect(copy).toContain("SIL Open Font License");
  });

  it.each(weights)("imports weight %s from local files only, and the boundary allows it", (weight) => {
    const specifier = `${pkg}/${weight}.css`;
    expect(MAIN).toContain(`import "${specifier}";`);
    expect(RUNTIME_ALLOWED).toContain(specifier);
    const css = readFileSync(requireFromWeb.resolve(specifier), "utf8");
    expect(css).not.toMatch(/https?:/);
    const urls = [...css.matchAll(/url\(\s*['"]?([^)'"\s]+)['"]?\s*\)/g)].map((match) => match[1] ?? "");
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) expect(url.startsWith("./files/"), url).toBe(true);
    expect(css).toContain(`font-family: '${family}'`);
  });
});
