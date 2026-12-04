import { createServerCoinGeckoClient } from "../data/coingecko/server-client";
import { createServerSolanaRpc } from "../data/solana/server-rpc";
import type { SolanaNetwork } from "../domain/solana-account";
import { getDashboard, type DashboardRun } from "./get-dashboard";
import { getTreasuryStatus, type TreasuryStatus } from "./get-treasury-status";
import { createTtlCache } from "./ttl-cache";

/** Server-side cache per address and network (brief: about 60 seconds). */
export const DASHBOARD_TTL_MS = 60_000;
/** Reading a Squads vault takes several RPC calls on a public endpoint: give up after this. */
export const STATUS_TIMEOUT_MS = 25_000;

const dashboards = createTtlCache<DashboardRun>({ ttlMs: DASHBOARD_TTL_MS, now: Date.now });
const statuses = createTtlCache<Promise<TreasuryStatus>>({ ttlMs: DASHBOARD_TTL_MS, now: Date.now });

const cacheKey = (address: string, network: SolanaNetwork) => `${network}:${address}`;

/** The dashboard for a treasury: one fetch per address and network per minute, shared by every viewer. */
export function getCachedDashboard(address: string, network: SolanaNetwork): DashboardRun {
  return dashboards.get(cacheKey(address, network), () =>
    getDashboard(
      { coingecko: createServerCoinGeckoClient(), solana: createServerSolanaRpc(network), now: Date.now },
      { address, network },
    ),
  );
}

/**
 * Squads badge and fetch time for the header, cached like the dashboard. When
 * the dashboard's tiles were fetched for this treasury, "checked" is when they
 * were, so the note is true of what the page shows.
 */
export async function getCachedTreasuryStatus(address: string, network: SolanaNetwork): Promise<TreasuryStatus> {
  const key = cacheKey(address, network);
  const status = await statuses.get(key, () =>
    getTreasuryStatus(
      { solana: createServerSolanaRpc(network), now: Date.now },
      { address, network, signal: AbortSignal.timeout(STATUS_TIMEOUT_MS) },
    ),
  );
  const run = dashboards.peek(key);
  return run ? { ...status, checkedAt: run.fetchedAt } : status;
}
