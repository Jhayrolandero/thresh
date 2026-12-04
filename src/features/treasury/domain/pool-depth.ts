/** Liquidity of one DEX pool that trades a token. */
export type PoolDepth = {
  poolAddress: string;
  name: string;
  dexId: string | null;
  /** Pool reserve in USD; null when CoinGecko has none. */
  liquidityUsd: number | null;
  volume24hUsd: number | null;
  baseTokenId: string | null;
  quoteTokenId: string | null;
};
