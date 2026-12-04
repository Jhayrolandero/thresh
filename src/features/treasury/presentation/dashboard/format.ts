const usdWhole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const amountSmall = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });

/** What a positive amount under a cent reads as: never a long decimal, never scientific notation ($7.9e-10). */
export const TINY_USD = "under $0.01";

/** True for an amount above zero and below one cent. */
export const isTinyUsd = (value: number): boolean => value > 0 && value < 0.01;

/** $3,338,265 · $12.40 · under $0.01: whole dollars from $1,000, cents from $1, "under $0.01" below that. */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1000) return usdWhole.format(value);
  if (abs >= 1) return usdCents.format(value);
  if (isTinyUsd(value)) return TINY_USD;
  if (abs < 0.01) return "$0";
  return usdCents.format(value);
}

/** "about $12.40", or "under $0.01" for a tiny amount ("about under" would not read). Capital for the start of a sentence. */
export function approxUsd(value: number, { capital = false }: { capital?: boolean } = {}): string {
  const text = isTinyUsd(value) ? TINY_USD : `about ${formatUsd(value)}`;
  return capital ? text[0].toUpperCase() + text.slice(1) : text;
}

/** +4.1% · −2.3% (a real minus sign) · 0.0%. */
export function formatPct(value: number, { sign = false, digits = 1 }: { sign?: boolean; digits?: number } = {}): string {
  if (!Number.isFinite(value)) return "—";
  const text = Math.abs(value).toFixed(digits);
  const isZero = Number(text) === 0;
  const prefix = isZero ? "" : value < 0 ? "−" : sign ? "+" : "";
  return `${prefix}${text}%`;
}

/** Token amounts: 4,000 · 12.5 · 0.00123. */
export function formatAmount(value: number): string {
  if (!Number.isFinite(value)) return "—";
  return Math.abs(value) >= 1 ? amount.format(value) : amountSmall.format(value);
}

/** 14:02 UTC, from unix milliseconds. */
export function formatUtcTime(ms: number): string {
  return `${new Date(ms).toISOString().slice(11, 16)} UTC`;
}
