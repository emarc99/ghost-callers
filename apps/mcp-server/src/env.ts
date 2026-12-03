/**
 * Returns a copy of `processEnv` with `dotEnv` added for every name the process
 * environment doesn't set. A process value, even an empty one, always wins.
 */
export function overlayEnv(
  processEnv: Readonly<Record<string, string | undefined>>,
  dotEnv: Readonly<Record<string, string | undefined>>,
): Record<string, string | undefined> {
  const merged: Record<string, string | undefined> = { ...processEnv };
  for (const [name, value] of Object.entries(dotEnv)) {
    if (value !== undefined && merged[name] === undefined) merged[name] = value;
  }
  return merged;
}
