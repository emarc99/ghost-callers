// Persona loader. The only runtime file in this package that imports node:*.
// Reads the persona data files, validates each one and checks that its id
// matches the file name. Reports the first failing file in file-name order.

import { readdir, readFile } from "node:fs/promises";
import { err, errorValue, ok } from "@ghost-callers/protocol";
import type { ErrorValue, Result } from "@ghost-callers/protocol";
import { validatePersona } from "./schema.js";
import type { Persona, PersonaErrorCode } from "./schema.js";

/** packages/callers/personas/, resolved the same way from src/ and dist/. */
export const PERSONAS_DIR: URL = new URL("../personas/", import.meta.url);

export interface PersonaLoadError {
  /** File name, e.g. "musa.json". "." when the directory itself can't be read. */
  readonly file: string;
  readonly error: ErrorValue<
    "persona_unreadable" | "persona_bad_json" | PersonaErrorCode | "persona_id_mismatch"
  >;
}

const fail = (file: string, error: PersonaLoadError["error"]): Result<never, PersonaLoadError> =>
  err({ file, error });

/** Reads every *.json in `dir` sorted by name, parses, validates, and checks id === file stem. */
export async function loadPersonas(
  dir: URL = PERSONAS_DIR,
): Promise<Result<readonly Persona[], PersonaLoadError>> {
  // A trailing slash keeps `new URL(name, base)` inside the directory.
  const base = dir.href.endsWith("/") ? dir : new URL(`${dir.href}/`);

  let names: string[];
  try {
    names = (await readdir(base)).filter((name) => name.endsWith(".json")).sort();
  } catch {
    return fail(".", errorValue("persona_unreadable", "The persona directory could not be read."));
  }

  const personas: Persona[] = [];
  for (const file of names) {
    let text: string;
    try {
      text = await readFile(new URL(encodeURIComponent(file), base), "utf8");
    } catch {
      return fail(file, errorValue("persona_unreadable", "The persona file could not be read."));
    }

    let json: unknown;
    try {
      json = JSON.parse(text);
    } catch {
      return fail(file, errorValue("persona_bad_json", "The persona file is not valid JSON."));
    }

    const validated = validatePersona(json);
    if (!validated.ok) return fail(file, validated.error);

    if (validated.value.id !== file.slice(0, -".json".length)) {
      return fail(
        file,
        errorValue("persona_id_mismatch", "The persona id does not match its file name.", {
          field: "id",
        }),
      );
    }
    personas.push(validated.value);
  }
  return ok(personas);
}
