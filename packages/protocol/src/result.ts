// Result and error model shared by every parsing and validating function in
// this package. Functions return a Result instead of throwing, so a broken
// USSD service under test produces an error value the simulator can record as
// a measurement while the run keeps going.
//
// Leaf module: it imports nothing. Error values are plain data (no Error
// instance, stack, cause or environment details), so they can be written
// verbatim into committed run JSON.

/**
 * A failure described as data. `message` is fixed text that names only the
 * failing field, input index or check. It never contains an input value (a
 * form field value, a body, an input, a status, a content type, an override or
 * a duration).
 */
export interface ErrorValue<Code extends string = string> {
  readonly code: Code;
  readonly message: string;
  /** Present on field-scoped errors (e.g. missing_field, empty_field, invalid_config). */
  readonly field?: string;
  /** Present on index-scoped errors (e.g. input_contains_delimiter). */
  readonly index?: number;
}

/** Either `{ ok: true, value }` or `{ ok: false, error }`. Discriminate on `ok`. */
export type Result<T, E = ErrorValue> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

/** Wraps a success value. The `never` error type lets it widen to any `Result<T, E>`. */
export const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });

/** Wraps a failure. The `never` value type lets it widen to any `Result<T, E>`. */
export const err = <E>(error: E): Result<never, E> => ({ ok: false, error });

/**
 * Builds an ErrorValue. `field` and `index` appear on the result only when
 * supplied, so an error without them has exactly the keys `code` and `message`
 * and survives a JSON round-trip unchanged. Only these two optional keys are
 * ever copied from `extra`, and an explicit `undefined` counts as not supplied.
 */
export const errorValue = <Code extends string>(
  code: Code,
  message: string,
  extra?: { readonly field?: string; readonly index?: number },
): ErrorValue<Code> => {
  const field = extra?.field;
  const index = extra?.index;
  return {
    code,
    message,
    ...(field !== undefined ? { field } : {}),
    ...(index !== undefined ? { index } : {}),
  };
};
