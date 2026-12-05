import "server-only";

import { createCoinGeckoClient } from "../data/coingecko/coingecko-client";
import { readCoinGeckoKey } from "../data/coingecko/coingecko-env";
import { createServerSolanaRpc } from "../data/solana/server-rpc";
import type { SolanaNetwork } from "../domain/solana-account";
import { loadHoldings, type HoldingsSnapshot } from "./holdings-source";

/** A slow CoinGecko call must not hang the agent. */
const COINGECKO_TIMEOUT_MS = 8000;

/**
 * A treasury's holdings on its own network, with the real clients: the same read the dashboard makes
 * (devnet balances are valued at mainnet prices). The signal cancels the requests, and so does the timeout.
 */
export function readServerHoldingsSnapshot(address: string, network: SolanaNetwork, signal: AbortSignal): Promise<HoldingsSnapshot> {
  const coingecko = createCoinGeckoClient({
    apiKey: readCoinGeckoKey(),
    fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(COINGECKO_TIMEOUT_MS)]) }),
  });
  return loadHoldings({ coingecko, solana: createServerSolanaRpc(network) }, address, network);
}
