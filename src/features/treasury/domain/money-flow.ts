import type { Transfer } from "./transfer";

export type MoneyFlow = {
  inUsd: number;
  outUsd: number;
  inCount: number;
  outCount: number;
  /** Transfers of a token with no price (not held now, or unpriced): left out of the dollars. */
  unpricedCount: number;
};

/** Token address to today's USD price, for the tokens we can price. */
export type PriceByToken = ReadonlyMap<string, number>;

/**
 * Token transfers in and out, valued at today's price of each token (the
 * transfer data carries no dollar value). Unpriced transfers are counted, not
 * treated as zero.
 */
export function moneyFlow(transfers: Transfer[], priceByToken: PriceByToken): MoneyFlow {
  const flow: MoneyFlow = { inUsd: 0, outUsd: 0, inCount: 0, outCount: 0, unpricedCount: 0 };
  for (const t of transfers) {
    const price = priceByToken.get(t.tokenAddress);
    if (price === undefined) {
      flow.unpricedCount += 1;
      continue;
    }
    const usd = t.amount * price;
    if (t.direction === "in") {
      flow.inUsd += usd;
      flow.inCount += 1;
    } else {
      flow.outUsd += usd;
      flow.outCount += 1;
    }
  }
  return flow;
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** One day of the money-flow bars: what went out and came in, in dollars at today's prices. */
export type DayFlow = { outUsd: number; inUsd: number };

/**
 * The last `days` days as rolling 24-hour buckets ending at nowMs, oldest first. Priced transfers only;
 * a transfer outside the window is left out.
 */
export function dailyFlow(transfers: Transfer[], priceByToken: PriceByToken, nowMs: number, days: number): DayFlow[] {
  const buckets: DayFlow[] = Array.from({ length: days }, () => ({ outUsd: 0, inUsd: 0 }));
  for (const t of transfers) {
    const price = priceByToken.get(t.tokenAddress);
    const at = Date.parse(t.blockTimestamp);
    if (price === undefined || Number.isNaN(at)) continue;
    const age = Math.floor((nowMs - at) / DAY_MS);
    if (age < 0 || age >= days) continue;
    const bucket = buckets[days - 1 - age];
    if (t.direction === "in") bucket.inUsd += t.amount * price;
    else bucket.outUsd += t.amount * price;
  }
  return buckets;
}

/** The biggest payment out, by dollar value at today's price. */
export type LargestPayment = { amount: number; symbol: string; toAddress: string; at: string; usd: number };

/** Null when nothing priced went out. */
export function largestPaymentOut(transfers: Transfer[], priceByToken: PriceByToken): LargestPayment | null {
  let best: LargestPayment | null = null;
  for (const t of transfers) {
    const price = priceByToken.get(t.tokenAddress);
    if (t.direction !== "out" || price === undefined) continue;
    const usd = t.amount * price;
    if (!best || usd > best.usd) best = { amount: t.amount, symbol: t.symbol?.trim() || "", toAddress: t.toAddress, at: t.blockTimestamp, usd };
  }
  return best;
}
