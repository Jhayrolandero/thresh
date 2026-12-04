const usdWhole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const amountSmall = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });

/** $3,338,265 · $12.40 · $0.0042: whole dollars from $1,000, cents from $1, two significant digits below. */
export function formatUsd(value: number): string {
  if (!Number.isFinite(value)) return "—";
  const abs = Math.abs(value);
  if (abs >= 1000) return usdWhole.format(value);
  if (abs >= 1) return usdCents.format(value);
  if (abs === 0) return "$0";
  return `${value < 0 ? "-" : ""}$${abs.toPrecision(2)}`;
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
