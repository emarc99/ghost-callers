import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import ts from "typescript";
import { defaultClientConditions, defaultServerConditions } from "vite";
import { describe, expect, it } from "vitest";
import * as viaName from "@ghost-callers/protocol";
import * as viaPath from "./index.js";

// Shared helpers. Tasks 17.2 and 17.3 reuse these.
export const packageDir = join(dirname(fileURLToPath(import.meta.url)), "..");
export const repoRoot = join(packageDir, "..", "..");

export function readJson(path: string): unknown {
  return JSON.parse(readFileSync(path, "utf8"));
}

interface RawTsConfig {
  readonly extends?: string;
  readonly include?: readonly string[];
  readonly exclude?: readonly string[];
  readonly compilerOptions?: Readonly<Record<string, unknown>>;
}

/** Reads a tsconfig file (comments allowed) as raw JSON, failing on any parse error. */
export function readTsConfig(path: string): RawTsConfig {
  const { config, error } = ts.readConfigFile(path, (p) => readFileSync(p, "utf8"));
  expect(error).toBeUndefined();
  return config as RawTsConfig;
}

interface Manifest {
  readonly name?: string;
  readonly version?: string;
  readonly private?: boolean;
  readonly type?: string;
  readonly main?: unknown;
  readonly module?: unknown;
  readonly types?: unknown;
  readonly exports?: Readonly<Record<string, Readonly<Record<string, string>>>>;
  readonly scripts?: Readonly<Record<string, string>>;
  readonly [key: string]: unknown;
}

const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
] as const;

function dependencyEntries(manifest: Manifest): [string, string][] {
  const entries: [string, string][] = [];
  for (const field of DEPENDENCY_FIELDS) {
    const block = manifest[field];
    if (block !== undefined && block !== null && typeof block === "object") {
      for (const [name, version] of Object.entries(block as Record<string, unknown>)) {
        entries.push([name, String(version)]);
      }
    }
  }
  return entries;
}

describe("package setup", () => {
  describe("manifest and tsconfig", () => {
    const manifest = readJson(join(packageDir, "package.json")) as Manifest;
    const tsconfig = readTsConfig(join(packageDir, "tsconfig.json"));
    const tsconfigBuild = readTsConfig(join(packageDir, "tsconfig.build.json"));
    const tsconfigBase = readTsConfig(join(repoRoot, "tsconfig.base.json"));

    describe("package.json", () => {
      it("has the workspace package name, is private, and is ESM", () => {
        expect(manifest.name).toBe("@ghost-callers/protocol");
        expect(manifest.private).toBe(true);
        expect(manifest.type).toBe("module");
      });

      it("exposes only the root entry, with conditions in the required order", () => {
        const exportsMap = manifest.exports;
        expect(exportsMap).toBeDefined();
        expect(Object.keys(exportsMap ?? {})).toEqual(["."]);
        const root = exportsMap?.["."];
        expect(root).toBeDefined();
        expect(Object.keys(root ?? {})).toEqual(["@ghost-callers/source", "types", "default"]);
        expect(root?.["@ghost-callers/source"]).toBe("./src/index.ts");
        expect(root?.["types"]).toBe("./dist/index.d.ts");
        expect(root?.["default"]).toBe("./dist/index.js");
      });

      it("has no top-level main, module or types fields", () => {
        expect(manifest).not.toHaveProperty("main");
        expect(manifest).not.toHaveProperty("module");
        expect(manifest).not.toHaveProperty("types");
      });

      it("has the typecheck and build scripts", () => {
        expect(manifest.scripts?.["typecheck"]).toBe("tsc --noEmit");
        expect(manifest.scripts?.["build"]).toBe("tsc -p tsconfig.build.json");
      });

      it("has zero dependencies", () => {
        const dependencies = manifest["dependencies"];
        expect(dependencies === undefined || Object.keys(dependencies as object).length === 0).toBe(
          true,
        );
      });

      it("takes shared tooling from the root, not from its own manifest", () => {
        const names = dependencyEntries(manifest).map(([name]) => name);
        for (const tool of ["typescript", "vitest", "fast-check"]) {
          expect(names).not.toContain(tool);
        }
      });

      it("has no workspace dependencies", () => {
        const entries = dependencyEntries(manifest);
        expect(entries.filter(([name]) => name.startsWith("@ghost-callers/"))).toEqual([]);
        expect(entries.filter(([, version]) => version.startsWith("workspace:"))).toEqual([]);
      });

      it("lists every external version as catalog:", () => {
        for (const [, version] of dependencyEntries(manifest)) {
          expect(version).toBe("catalog:");
        }
      });
    });

    describe("tsconfig.json", () => {
      it("extends the base config and checks src without emitting", () => {
        expect(tsconfig.extends).toBe("../../tsconfig.base.json");
        expect(tsconfig.include).toEqual(["src"]);
        expect(tsconfig.compilerOptions?.["noEmit"]).toBe(true);
      });

      it("sets no rootDir or outDir", () => {
        expect(tsconfig.compilerOptions).not.toHaveProperty("rootDir");
        expect(tsconfig.compilerOptions).not.toHaveProperty("outDir");
      });
    });

    describe("tsconfig.build.json", () => {
      it("extends tsconfig.json and emits src into dist", () => {
        expect(tsconfigBuild.extends).toBe("./tsconfig.json");
        expect(tsconfigBuild.compilerOptions?.["noEmit"]).toBe(false);
        expect(tsconfigBuild.compilerOptions?.["rootDir"]).toBe("src");
        expect(tsconfigBuild.compilerOptions?.["outDir"]).toBe("dist");
      });

      it("clears the source condition so dependents read built declarations", () => {
        expect(tsconfigBuild.compilerOptions?.["customConditions"]).toEqual([]);
      });

      it("excludes tests and shared generators from the build", () => {
        expect(tsconfigBuild.exclude).toContain("src/**/*.test.ts");
        expect(tsconfigBuild.exclude).toContain("src/testing/**");
      });
    });

    describe("tsconfig.base.json", () => {
      it("sets the source export condition", () => {
        const conditions = tsconfigBase.compilerOptions?.["customConditions"];
        expect(conditions).toContain("@ghost-callers/source");
      });
    });
  });

  describe("build program", () => {
    const norm = (path: string): string => path.replace(/\\/g, "/");
    const pkg = norm(packageDir);
    const srcDir = `${pkg}/src`;
    const testingDir = `${srcDir}/testing`;
    const distDir = `${pkg}/dist`;
    const isTestFile = (file: string): boolean => /\.test\.ts$/.test(file);
    const isUnder = (file: string, dir: string): boolean => file.startsWith(`${dir}/`);

    const SOURCE_MODULES = [
      "back",
      "config",
      "gsm7",
      "http",
      "index",
      "reply",
      "request",
      "result",
      "screen",
      "text",
      "timing",
    ];

    const host: ts.ParseConfigFileHost = {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (d) => {
        throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
      },
    };

    function parseBuildConfig(): ts.ParsedCommandLine {
      const parsed = ts.getParsedCommandLineOfConfigFile(
        join(packageDir, "tsconfig.build.json"),
        undefined,
        host,
      );
      expect(parsed).toBeDefined();
      if (parsed === undefined) throw new Error("tsconfig.build.json did not parse");
      return parsed;
    }

    it("parses tsconfig.build.json into emit options for src and dist", () => {
      const parsed = parseBuildConfig();
      expect(parsed.errors).toEqual([]);
      expect(parsed.options.noEmit ?? false).toBe(false);
      expect(norm(parsed.options.rootDir ?? "")).toBe(srcDir);
      expect(norm(parsed.options.outDir ?? "")).toBe(distDir);
      expect((parsed.options.customConditions ?? []).length).toBe(0);
    });

    it("roots the build at every Source_Module and no test or testing file", () => {
      const roots = parseBuildConfig().fileNames.map(norm);
      expect(roots.length).toBeGreaterThan(0);
      for (const name of SOURCE_MODULES) {
        expect(roots).toContain(`${srcDir}/${name}.ts`);
      }
      expect(roots.filter(isTestFile)).toEqual([]);
      expect(roots.filter((file) => isUnder(file, testingDir))).toEqual([]);
    });

    it("compiles no test or testing file, and nothing outside the declared roots", () => {
      const parsed = parseBuildConfig();
      const roots = new Set(parsed.fileNames.map(norm));
      // Creates the program only; never emits.
      const program = ts.createProgram({ rootNames: parsed.fileNames, options: parsed.options });
      const inPackage = program
        .getSourceFiles()
        .map((file) => norm(file.fileName))
        .filter((file) => isUnder(file, pkg));
      expect(inPackage.length).toBeGreaterThan(0);
      expect(inPackage.filter(isTestFile)).toEqual([]);
      expect(inPackage.filter((file) => isUnder(file, testingDir))).toEqual([]);
      expect(inPackage.filter((file) => isUnder(file, srcDir) && !roots.has(file))).toEqual([]);
    }, 60_000);

    it("emits every root file only under dist", () => {
      const parsed = parseBuildConfig();
      for (const root of parsed.fileNames) {
        const outputs = ts
          .getOutputFileNames(parsed, root, ts.sys.useCaseSensitiveFileNames)
          .map(norm);
        expect(outputs.length).toBeGreaterThan(0);
        for (const output of outputs) {
          expect(isUnder(output, distDir)).toBe(true);
          expect(isUnder(output, srcDir)).toBe(false);
        }
      }
      const indexOutputs = ts
        .getOutputFileNames(
          parsed,
          join(packageDir, "src", "index.ts"),
          ts.sys.useCaseSensitiveFileNames,
        )
        .map(norm);
      expect(indexOutputs).toContain(`${distDir}/index.js`);
      expect(indexOutputs).toContain(`${distDir}/index.d.ts`);
    });
  });

  describe("source condition resolution", () => {
    const norm = (path: string): string => path.replace(/\\/g, "/");
    const indexSource = norm(join(packageDir, "src", "index.ts"));

    function parseTsConfig(): ts.ParsedCommandLine {
      const parsed = ts.getParsedCommandLineOfConfigFile(join(packageDir, "tsconfig.json"), undefined, {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: (d) => {
          throw new Error(ts.flattenDiagnosticMessageText(d.messageText, "\n"));
        },
      });
      expect(parsed).toBeDefined();
      if (parsed === undefined) throw new Error("tsconfig.json did not parse");
      return parsed;
    }

    function resolveSelf(options: ts.CompilerOptions): ts.ResolvedModuleFull | undefined {
      return ts.resolveModuleName(
        "@ghost-callers/protocol",
        join(packageDir, "src", "index.ts"),
        options,
        ts.sys,
        undefined,
        undefined,
        ts.ModuleKind.ESNext,
      ).resolvedModule;
    }

    it("resolves the package name to src/index.ts through the source condition", () => {
      const options = parseTsConfig().options;
      expect(options.customConditions).toContain("@ghost-callers/source");
      const resolved = resolveSelf(options);
      expect(resolved).toBeDefined();
      expect(norm(resolved?.resolvedFileName ?? "")).toBe(indexSource);
      expect(resolved?.extension).toBe(".ts");
    });

    it("does not resolve to src/index.ts once the source condition is removed", () => {
      const options: ts.CompilerOptions = { ...parseTsConfig().options, customConditions: [] };
      const resolved = resolveSelf(options);
      // Unresolved when dist/ is absent; points at dist/ when it is present. Never at src/.
      expect(resolved === undefined || norm(resolved.resolvedFileName) !== indexSource).toBe(true);
    });

    it("loads the same module through the package name and through the relative path", () => {
      expect(typeof viaName.parseText).toBe("function");
      expect(viaName.parseText).toBe(viaPath.parseText);
    });

    it("keeps the source condition ahead of Vite's defaults in the root vitest config", async () => {
      interface RootConfig {
        readonly resolve?: { readonly conditions?: readonly string[] };
        readonly ssr?: { readonly resolve?: { readonly conditions?: readonly string[] } };
        readonly test?: { readonly include?: unknown };
      }
      const configUrl = pathToFileURL(join(repoRoot, "vitest.config.ts")).href;
      const loaded = (await import(/* @vite-ignore */ configUrl)) as { readonly default: RootConfig };
      const config = loaded.default;
      expect(config.resolve?.conditions).toEqual(["@ghost-callers/source", ...defaultClientConditions]);
      expect(config.ssr?.resolve?.conditions).toEqual([
        "@ghost-callers/source",
        ...defaultServerConditions,
      ]);
      expect(config.test?.include).toBeUndefined();
    });
  });
});
