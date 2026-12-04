/** Spot USD price of a CoinGecko coin, with its 24h change. */
export type CoinPrice = {
  coinId: string;
  usd: number;
  change24hPct: number | null;
};

/** One point of a USD price history. */
export type PricePoint = {
  /** Unix milliseconds. */
  timestamp: number;
  priceUsd: number;
};
