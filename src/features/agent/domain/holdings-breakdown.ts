import { formatPct } from "@/features/rules/domain/format";
import { tokenAmount, usd } from "@/features/watch/domain/format-facts";
import type { Holding } from "@/features/treasury/domain/holding";
import { holdingShares } from "@/features/treasury/domain/portfolio";

/** What the breakdown reads of a treasury's holdings (the dashboard's HoldingsSnapshot fits). */
export type BreakdownInput = { holdings: Holding[]; totalValueUsd: number; holdingCount: number; truncated: boolean };

/** Coins listed by holdings_breakdown; the rest are counted. */
export const BREAKDOWN_LISTED = 10;

export type BreakdownCoin = { symbol: string; amount: string; valueUsd: string; share: string };

export type HoldingsBreakdown = {
  totalValueUsd: string;
  coins: BreakdownCoin[];
  /** Holdings counted but not listed (a coin with no price counts here too). */
  moreCount: number;
  /** The listed coins' combined share is not given; this is the rest's, of the priced total. */
  restShare: string;
  /** CoinGecko's count of holdings is higher than what was read (the page cap stopped the read). */
  truncated: boolean;
};

/**
 * Per coin: symbol, amount, USD value and share of the total, largest value first, the top
 * BREAKDOWN_LISTED with the rest counted. The same priced, sorted shares the dashboard's Holdings tile lists.
 * Values are written the way a member reads them: the model copies them, never calculates.
 */
export function breakdownOf(snapshot: BreakdownInput): HoldingsBreakdown {
  const shares = holdingShares(snapshot.holdings, snapshot.totalValueUsd);
  const listed = shares.slice(0, BREAKDOWN_LISTED);
  const balanceOf = new Map(snapshot.holdings.map((h) => [h.tokenAddress, h.balance]));
  return {
    totalValueUsd: usd(snapshot.totalValueUsd),
    coins: listed.map((s) => ({ symbol: s.label, amount: tokenAmount(balanceOf.get(s.tokenAddress) ?? 0), valueUsd: usd(s.valueUsd), share: formatPct(s.sharePct) })),
    moreCount: Math.max(0, snapshot.holdingCount - listed.length),
    restShare: formatPct(shares.slice(BREAKDOWN_LISTED).reduce((sum, s) => sum + s.sharePct, 0)),
    truncated: snapshot.truncated,
  };
}
