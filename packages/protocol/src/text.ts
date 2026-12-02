// Text codec for the USSD `text` field. The gateway sends every input the
// caller has made so far, joined with `*`: `1*2*5000` is the keypress 1, the
// keypress 2, then the typed value 5000. The first request of a session has an
// empty `text`.
//
// Both functions are pure and total. The only import is the Result helpers.

import { err, errorValue, ok } from "./result.js";
import type { ErrorValue, Result } from "./result.js";

// The separator the gateway puts between inputs.
const TEXT_DELIMITER = "*";

/**
 * Splits a `text` field into the caller's inputs, in order.
 *
 * The empty string means no inputs and gives `[]`. A plain `"".split("*")`
 * would give `[""]`, which reads as one empty input. Any other text is split
 * on every `*`, and empty substrings are kept: `1*2*5000` gives
 * `["1", "2", "5000"]`, `1**2` gives `["1", "", "2"]` and `*` gives `["", ""]`.
 *
 * It always succeeds, so it returns a plain list rather than a Result.
 */
export function parseText(text: string): readonly string[] {
  return text === "" ? [] : text.split(TEXT_DELIMITER);
}

export type TextSerializeErrorCode = "input_contains_delimiter";

/**
 * Joins inputs with `*` into a `text` field. An empty list gives `""`.
 *
 * Once joined, an input that contains `*` can't be told apart from two
 * inputs, so the call fails with `input_contains_delimiter` and the `index` of
 * the first such input. The message names only that index, never the input.
 *
 * Joining loses nothing only for non-empty inputs without `*`: `[]` and `[""]`
 * both join to `""`, and `parseText("")` returns `[]`.
 */
export function serializeText(
  inputs: readonly string[],
): Result<string, ErrorValue<TextSerializeErrorCode>> {
  for (const [index, input] of inputs.entries()) {
    if (input.includes(TEXT_DELIMITER)) {
      return err(
        errorValue(
          "input_contains_delimiter",
          `input at index ${index} contains the ${TEXT_DELIMITER} delimiter`,
          { index },
        ),
      );
    }
  }
  return ok(inputs.join(TEXT_DELIMITER));
}
