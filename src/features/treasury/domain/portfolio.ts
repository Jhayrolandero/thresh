import { isStablecoin } from "./coin-mints";
import type { Holding } from "./holding";
import type { SolanaNetwork } from "./solana-account";
import { shortenAddress } from "./solana-address";

/** Ticker for display; a token CoinGecko has no symbol for shows its shortened address. */
export function holdingLabel(holding: Pick<Holding, "symbol" | "tokenAddress">): string {
  return holding.symbol?.trim() || shortenAddress(holding.tokenAddress);
}

type Priced = Holding & { valueUsd: number };
const hasValue = (h: Holding): h is Priced => h.valueUsd !== null && h.valueUsd > 0;

/**
 * 24h change of the whole treasury, from each coin's own 24h change:
 * (value now - value a day ago) / value a day ago, over the coins that have a
 * change. Null when none does. Coins without a change are left out of both
 * sides, so they neither help nor hurt the number.
 */
export function weightedChange24hPct(holdings: Holding[]): number | null {
  let now = 0;
  let before = 0;
  for (const h of holdings) {
    if (!hasValue(h) || h.priceChange24hPct === null) continue;
    const factor = 1 + h.priceChange24hPct / 100;
    if (factor <= 0) continue;
    now += h.valueUsd;
    before += h.valueUsd / factor;
  }
  return before > 0 ? ((now - before) / before) * 100 : null;
}

export type StableShare = { valueUsd: number; sharePct: number; symbols: string[] };

/** Dollar stablecoins (by mint) as a share of the total. */
export function stableShare(holdings: Holding[], network: SolanaNetwork, totalValueUsd: number): StableShare {
  const stables = holdings.filter((h) => hasValue(h) && isStablecoin(network, h.tokenAddress)) as Priced[];
  const valueUsd = stables.reduce((sum, h) => sum + h.valueUsd, 0);
  return {
    valueUsd,
    sharePct: totalValueUsd > 0 ? (valueUsd / totalValueUsd) * 100 : 0,
    symbols: stables.map(holdingLabel),
  };
}

export type HoldingShare = {
  tokenAddress: string;
  label: string;
  valueUsd: number;
  sharePct: number;
  change24hPct: number | null;
};

/** Priced holdings, largest first, each with its share of the total. */
export function holdingShares(holdings: Holding[], totalValueUsd: number): HoldingShare[] {
  return holdings
    .filter(hasValue)
    .sort((a, b) => b.valueUsd - a.valueUsd)
    .map((h) => ({
      tokenAddress: h.tokenAddress,
      label: holdingLabel(h),
      valueUsd: h.valueUsd,
      sharePct: totalValueUsd > 0 ? (h.valueUsd / totalValueUsd) * 100 : 0,
      change24hPct: h.priceChange24hPct,
    }));
}

/** Token address to USD price, for the tokens that have one. */
export function priceByToken(holdings: Holding[]): Map<string, number> {
  const prices = new Map<string, number>();
  for (const h of holdings) if (h.priceUsd !== null) prices.set(h.tokenAddress, h.priceUsd);
  return prices;
}

/** The n largest priced holdings that pass the filter, largest first. */
export function topHoldings(holdings: Holding[], n: number, accept: (h: Holding) => boolean = () => true): Holding[] {
  return holdings
    .filter((h) => hasValue(h) && accept(h))
    .sort((a, b) => (b.valueUsd ?? 0) - (a.valueUsd ?? 0))
    .slice(0, n);
}
