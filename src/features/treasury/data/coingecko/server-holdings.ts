import type { HoldingsSummary } from "../../domain/holding";
import { createCoinGeckoClient } from "./coingecko-client";
import { readCoinGeckoKey } from "./coingecko-env";
import { getHoldingsSummary } from "./holdings-summary";

/** A slow CoinGecko call must not hang the page or the agent. */
const COINGECKO_TIMEOUT_MS = 8000;

/**
 * Count and total USD of a wallet's holdings with the real client: key from
 * COIN_GECKO_KEY (read per call, so a missing key fails that call only). The
 * signal cancels the request, and so does the timeout.
 */
export function readServerHoldings(address: string, signal: AbortSignal): Promise<HoldingsSummary> {
  return getHoldingsSummary(
    createCoinGeckoClient({
      apiKey: readCoinGeckoKey(),
      fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(COINGECKO_TIMEOUT_MS)]) }),
    }),
    address,
  );
}
