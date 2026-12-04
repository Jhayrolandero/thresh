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
