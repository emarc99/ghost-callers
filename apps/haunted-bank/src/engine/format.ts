/**
 * Format a whole-naira amount for the wire: `NGN 5,000`.
 * Separators are built by hand (no Intl) so output never depends on locale
 * data and never contains a non-breaking space.
 */
export function formatNaira(amount: number): string {
  const digits = String(Math.trunc(Math.abs(amount)));
  let grouped = "";
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) {
      grouped += ",";
    }
    grouped += digits.charAt(i);
  }
  return `NGN ${grouped}`;
}
