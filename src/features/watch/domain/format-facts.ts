import { formatPct } from "@/features/rules/domain/format";

const usdWhole = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });
const usdCents = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amountBig = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const amountSmall = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 3 });

/** $3,338,265 · $12.40 · $0.0042: whole dollars from $1,000, cents from $1, two significant digits below. */
export function usd(value: number): string {
  const abs = Math.abs(value);
  if (abs >= 1000) return usdWhole.format(value);
  if (abs >= 1) return usdCents.format(value);
  if (abs === 0) return "$0";
  return `${value < 0 ? "-" : ""}$${abs.toPrecision(2)}`;
}

/** 4,000 · 12.5 · 0.00123. */
export function tokenAmount(value: number): string {
  return Math.abs(value) >= 1 ? amountBig.format(value) : amountSmall.format(value);
}

/** A change's size, without its direction (the words say that): 12.3% */
export const pctSize = (value: number): string => formatPct(Math.abs(value));
