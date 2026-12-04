/**
 * Token amounts as integers in the token's smallest unit (bigint: they can
 * pass 2^53), and their display. Pure.
 */

/** "0.009": raw units as a decimal string, at most maxFraction digits after the point, trailing zeros dropped (rounded down). */
export function formatUnits(raw: bigint, decimals: number, maxFraction = 6): string {
  const negative = raw < BigInt(0);
  const abs = negative ? -raw : raw;
  const scale = BigInt(10) ** BigInt(decimals);
  const whole = abs / scale;
  let fraction = (abs % scale).toString().padStart(decimals, "0").slice(0, Math.min(decimals, maxFraction)).replace(/0+$/, "");
  if (fraction === "" && whole === BigInt(0) && abs > BigInt(0)) {
    // Too small to show at maxFraction digits: show its first significant digits instead of "0".
    fraction = (abs % scale).toString().padStart(decimals, "0").replace(/0+$/, "");
  }
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

/** A decimal number of tokens ("12.5") as raw units, rounded down; null when it is not a plain non-negative decimal. */
export function parseUnits(amount: string, decimals: number): bigint | null {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) return null;
  const fraction = (match[2] ?? "").slice(0, decimals).padEnd(decimals, "0");
  return BigInt(match[1]) * BigInt(10) ** BigInt(decimals) + BigInt(fraction || "0");
}

/** ceil(raw × fraction), for a fraction in [0, 1], at 1e-9 precision. */
export function scaleUp(raw: bigint, fraction: number): bigint {
  const PRECISION = BigInt(1_000_000_000);
  const scaled = BigInt(Math.ceil(Math.min(1, Math.max(0, fraction)) * Number(PRECISION)));
  return (raw * scaled + PRECISION - BigInt(1)) / PRECISION;
}
