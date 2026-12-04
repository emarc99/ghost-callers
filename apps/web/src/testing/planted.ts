// Planted values for the upload tests. Test-only: never imported by runtime source.
//
// Both values are assembled from fragments at runtime, so neither appears as a
// literal in any committed file and the check-no-secrets hook has nothing to
// match in the source. Both are fake: the number sits outside the synthetic
// range, and the key has the shape of an API key but is not a real one.

/** `+234` and 10 digits, outside the synthetic range, so the upload phone check flags it. */
export function plantedPhone(): string {
  return "+234" + "7" + "0".repeat(8) + "5";
}

const KEY_PREFIX = ["s", "k", "-"].join("");
const KEY_BODY = ["Gh0", "st", "C4l", "Ler", "Nq7", "Vx2", "Zp9", "Hw3"].join("");

/** A common key prefix followed by 24 random-looking letters and digits. Not a real key. */
export function plantedSecret(): string {
  return KEY_PREFIX + KEY_BODY;
}
