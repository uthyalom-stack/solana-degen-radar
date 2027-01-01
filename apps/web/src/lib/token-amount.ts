/**
 * Convert a human decimal amount to SPL base units without floating-point rounding.
 * Excess decimal precision is rejected rather than silently rounded.
 */
export function decimalToBaseUnits(value: string | number, decimals: number): string {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) {
    throw new Error("Token decimals must be an integer from 0 to 18");
  }
  const text = String(value).trim();
  if (!/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(text)) {
    throw new Error("Enter a positive decimal token amount");
  }
  const [whole, fraction = ""] = text.split(".");
  if (fraction.length > decimals) {
    throw new Error(`Amount has more than ${decimals} decimal places for this token`);
  }
  const scale = BigInt(10) ** BigInt(decimals);
  const fractionalUnits = fraction ? BigInt(fraction.padEnd(decimals, "0")) : BigInt(0);
  const units = BigInt(whole) * scale + fractionalUnits;
  if (units <= BigInt(0)) throw new Error("Amount must be greater than zero");
  return units.toString();
}
