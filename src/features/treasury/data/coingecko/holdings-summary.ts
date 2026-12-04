import type { HoldingsSummary } from "../../domain/holding";
import { COINGECKO_ATTRIBUTION } from "../../domain/attribution";
import type { CoinGeckoClient } from "./coingecko-client";

/**
 * Count and total USD of a wallet's Solana holdings. Totals come from
 * CoinGecko's first page, which covers the whole wallet, so one page is enough.
 */
export async function getHoldingsSummary(
  client: Pick<CoinGeckoClient, "getWalletBalances">,
  address: string,
): Promise<HoldingsSummary> {
  const balances = await client.getWalletBalances(address, { maxPages: 1 });
  return {
    address,
    holdingCount: balances.holdingCount,
    totalValueUsd: balances.totalValueUsd,
    attribution: COINGECKO_ATTRIBUTION,
  };
}
