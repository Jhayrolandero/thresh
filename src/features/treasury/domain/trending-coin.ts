export type TrendingCoin = {
  id: string;
  name: string;
  symbol: string;
  marketCapRank: number | null;
  thumbUrl: string | null;
  priceUsd: number | null;
  priceChange24hPct: number | null;
  /** Position in CoinGecko's trending list, 0 = top. */
  score: number;
};
