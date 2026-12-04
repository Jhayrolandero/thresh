import { z } from "zod";

/** A decimal number sent as a string ("123.45"). Null is not accepted: use .nullable() so null stays null. */
export const decimalString = z.string().transform((value, ctx) => {
  const n = Number(value);
  if (value.trim() === "" || !Number.isFinite(n)) {
    ctx.addIssue({ code: "custom", message: `not a decimal number: "${value}"` });
    return z.NEVER;
  }
  return n;
});

/**
 * raw / 10^decimals, done on the digit string so big raw amounts (above 2^53)
 * lose no precision before the final Number().
 */
export function rawToAmount(raw: string, decimals: number): number {
  if (!/^\d+$/.test(raw)) throw new RangeError(`raw amount is not an unsigned integer: "${raw}"`);
  if (decimals === 0) return Number(raw);
  const padded = raw.padStart(decimals + 1, "0");
  const whole = padded.slice(0, -decimals);
  const fraction = padded.slice(-decimals);
  return Number(`${whole}.${fraction}`);
}
