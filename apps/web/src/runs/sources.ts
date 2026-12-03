// The only file in src/ that calls import.meta.glob. Tests never import it;
// they hand hand-built module maps to loadLibrary instead.
//
// Each glob is lazy: a value is a loader that resolves to the parsed JSON
// (`import: "default"`). A pattern with no match yields `{}`, so a missing
// eval/ folder, an empty fixtures folder or a missing results file never
// breaks the build.

export type ModuleMap = Readonly<Record<string, () => Promise<unknown>>>;

/** Every JSON file under the repo's eval/ folder, minus package and tsconfig files. */
export const evalModules: ModuleMap = import.meta.glob(
  ["../../../../eval/**/*.json", "!**/node_modules/**", "!**/package.json", "!**/tsconfig*.json"],
  { import: "default" },
);

/** The bundled sample runs, used only when eval/ holds no valid run. */
export const fixtureModules: ModuleMap = import.meta.glob("./fixtures/*.json", { import: "default" });

/** The recorded fast-check results for the PBT vs. Ghost Callers matrix. */
export const pbtModules: ModuleMap = import.meta.glob(
  "../../../haunted-bank/results/pbt-broken-mode.json",
  { import: "default" },
);
