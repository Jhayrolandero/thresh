import { formatPct } from "@/features/rules/domain/format";
import { tokenAmount, usd } from "@/features/watch/domain/format-facts";
import { isStablecoin } from "@/features/treasury/domain/coin-mints";
import type { Holding } from "@/features/treasury/domain/holding";
import type { PoolDepth } from "@/features/treasury/domain/pool-depth";
import { holdingLabel, topHoldings } from "@/features/treasury/domain/portfolio";
import { deepestPool, priceImpactPct } from "@/features/treasury/domain/sell-cost";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** Coins read per holding_liquidity call: each costs one CoinGecko pools call. */
export const LIQUIDITY_COINS = 3;

export type LiquidityCandidates = { holdings: Holding[]; note?: string };

/**
 * The coins to read pools for: the one the member named (if held), or the largest non-stable holdings
 * (at most LIQUIDITY_COINS, as the dashboard's pools tile picks them). A dollar stablecoin has no price impact to report.
 */
export function liquidityCandidates(holdings: Holding[], network: SolanaNetwork, named?: string): LiquidityCandidates {
  const wanted = named?.trim().toLowerCase();
  if (!wanted) return { holdings: topHoldings(holdings, LIQUIDITY_COINS, (h) => !isStablecoin(network, h.tokenAddress)) };
  const match = topHoldings(holdings, holdings.length).find((h) => holdingLabel(h).toLowerCase() === wanted || h.name?.trim().toLowerCase() === wanted);
  if (!match) return { holdings: [], note: `The treasury holds no priced coin called "${named}": say so, and quote no liquidity.` };
  if (isStablecoin(network, match.tokenAddress)) return { holdings: [], note: `${holdingLabel(match)} is a dollar stablecoin: selling it moves no price, so no pool depth is given.` };
  return { holdings: [match] };
}

export type CoinLiquidity = {
  symbol: string;
  positionUsd: string;
  amount: string;
  /** null: CoinGecko gave no pools for it (or the read failed). */
  deepestPool: { name: string; dex: string | null; liquidityUsd: string } | null;
  poolCount: number;
  /** Selling the whole position into the deepest pool, by the dashboard's estimate (amount / (2 x pool liquidity)); null without a pool. */
  impactSellingAll: string | null;
};

/** A tiny impact never reads as "0%": that would say selling moves nothing at all. */
const impactText = (pct: number) => (pct > 0 && pct < 0.1 ? "under 0.1%" : formatPct(pct));

/** Per coin: its position, how deep its best pool is, and what selling all of it would cost by the dashboard's own estimate. */
export function liquidityOf(candidates: Holding[], pools: ReadonlyMap<string, PoolDepth[]>): CoinLiquidity[] {
  return candidates.map((h) => {
    const list = pools.get(h.tokenAddress) ?? [];
    const deepest = deepestPool(list);
    const positionUsd = h.valueUsd ?? 0;
    return {
      symbol: holdingLabel(h),
      positionUsd: usd(positionUsd),
      amount: tokenAmount(h.balance),
      deepestPool: deepest ? { name: deepest.name, dex: deepest.dexId, liquidityUsd: usd(deepest.liquidityUsd) } : null,
      poolCount: list.length,
      impactSellingAll: deepest ? impactText(priceImpactPct(positionUsd, deepest.liquidityUsd)) : null,
    };
  });
}
