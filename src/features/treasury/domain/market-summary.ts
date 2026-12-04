/** Whole-market numbers from CoinGecko /global. */
export type MarketSummary = {
  totalMarketCapUsd: number;
  totalVolumeUsd: number;
  marketCapChange24hPct: number | null;
  /** Share of total market cap by coin symbol (btc, eth, sol, ...), in percent. */
  marketCapPercentage: Record<string, number>;
  activeCryptocurrencies: number | null;
  /** Unix seconds. */
  updatedAt: number;
  fearAndGreed: { value: number; sentiment: string } | null;
};
