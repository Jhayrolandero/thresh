/** An integer amount in a token's smallest unit as a decimal string: "1488440", 9 gives "0.00148844". No floats, no trailing zeros. */
export function formatUnits(raw: bigint, decimals: number): string {
  const negative = raw < BigInt(0);
  const digits = (negative ? -raw : raw).toString().padStart(decimals + 1, "0");
  const whole = digits.slice(0, digits.length - decimals);
  const fraction = digits.slice(digits.length - decimals).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fraction ? `.${fraction}` : ""}`;
}

const pad = (n: number) => String(n).padStart(2, "0");

/** "2026-12-04 13:38", in UTC so the server and the browser print the same text. */
export function formatUtc(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}
