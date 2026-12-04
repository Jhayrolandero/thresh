import type { HoldingsSnapshot } from "@/features/treasury/application/holdings-source";
import { isStablecoin } from "@/features/treasury/domain/coin-mints";
import { holdingLabel } from "@/features/treasury/domain/portfolio";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { HoldingsView } from "../domain/swap-plan";

/** Pure: the holdings a rule was checked on, as the drafter sizes a swap (one position per mint, ticker upper case as the rules name it). */
export function holdingsView(snapshot: HoldingsSnapshot, network: SolanaNetwork): HoldingsView {
  return {
    totalValueUsd: snapshot.totalValueUsd,
    positions: snapshot.holdings.flatMap((h) => {
      if (!/^\d+$/.test(h.balanceRaw)) return [];
      return [{ mint: h.tokenAddress, symbol: holdingLabel(h).toUpperCase(), decimals: h.decimals, amountRaw: BigInt(h.balanceRaw), valueUsd: h.valueUsd, stable: isStablecoin(network, h.tokenAddress) }];
    }),
  };
}
