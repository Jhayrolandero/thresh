import type { TrendingCoin } from "./trending-coin";

export type TrendingPick = {
  coinId: string;
  symbol: string;
  name: string;
  /** Place in CoinGecko's trending list, 1 = top. */
  rank: number;
  /** True when the treasury holds this coin. */
  held: boolean;
};

/**
 * One trending coin to mention: the highest-ranked one the treasury holds,
 * else the top of the list. Null when the list is empty.
 */
export function pickTrending(trending: TrendingCoin[], heldCoinIds: ReadonlySet<string>): TrendingPick | null {
  const byRank = [...trending].sort((a, b) => a.score - b.score);
  const coin = byRank.find((c) => heldCoinIds.has(c.id)) ?? byRank[0];
  if (!coin) return null;
  return {
    coinId: coin.id,
    symbol: coin.symbol.toUpperCase(),
    name: coin.name,
    rank: coin.score + 1,
    held: heldCoinIds.has(coin.id),
  };
}
