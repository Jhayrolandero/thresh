/** Spot USD price of a CoinGecko coin, with its 24h change. */
export type CoinPrice = {
  coinId: string;
  usd: number;
  change24hPct: number | null;
};

/**
 * Last price vs the last price at or before fromMs, in percent; null when the history does not
 * reach back that far. With a tolerance, a history that starts up to that long after fromMs
 * counts from its first point (a "30 day" chart really spans a little less than 30 days).
 */
export function priceChangePct(prices: readonly PricePoint[], fromMs: number, toleranceMs = 0): number | null {
  const sorted = [...prices].sort((a, b) => a.timestamp - b.timestamp);
  const end = sorted.at(-1);
  const start = sorted.filter((p) => p.timestamp <= fromMs).at(-1) ?? (sorted[0] && sorted[0].timestamp <= fromMs + toleranceMs ? sorted[0] : undefined);
  if (!start || !end || start.priceUsd <= 0) return null;
  return ((end.priceUsd - start.priceUsd) / start.priceUsd) * 100;
}

/** One point of a USD price history. */
export type PricePoint = {
  /** Unix milliseconds. */
  timestamp: number;
  priceUsd: number;
};
