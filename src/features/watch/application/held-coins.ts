import type { HoldingsSnapshot } from "@/features/treasury/application/holdings-source";
import { holdingLabel } from "@/features/treasury/domain/portfolio";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { snapshotHoldings } from "@/features/rules/application/rule-snapshot";

import type { HeldCoin } from "../domain/detect-price-moves";

/**
 * Pure: the coins a treasury holds as the price-move detector reads them, one
 * per ticker (as the rules see them), each with the CoinGecko id of its
 * largest holding so its news can be looked up.
 */
export function heldCoins(snapshot: HoldingsSnapshot, network: SolanaNetwork): HeldCoin[] {
  const idOf = new Map<string, { coinId: string; valueUsd: number }>();
  for (const h of snapshot.holdings) {
    if (!h.coingeckoCoinId || h.valueUsd === null || h.valueUsd <= 0) continue;
    const symbol = holdingLabel(h).toUpperCase();
    const known = idOf.get(symbol);
    if (!known || h.valueUsd > known.valueUsd) idOf.set(symbol, { coinId: h.coingeckoCoinId, valueUsd: h.valueUsd });
  }
  return snapshotHoldings(snapshot, network).coins.map((c) => ({
    symbol: c.symbol,
    coinId: idOf.get(c.symbol)?.coinId ?? null,
    sharePct: c.sharePct,
    valueUsd: c.valueUsd,
    change24hPct: c.change24hPct,
  }));
}
