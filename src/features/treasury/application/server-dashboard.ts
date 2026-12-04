import { createServerCoinGeckoClient } from "../data/coingecko/server-client";
import { createServerSolanaRpc } from "../data/solana/server-rpc";
import type { SolanaNetwork } from "../domain/solana-account";
import { getDashboard, type DashboardRun } from "./get-dashboard";
import { getTreasuryStatus, type TreasuryStatus } from "./get-treasury-status";
import { loadTreasurySources, type SourcesDeps, type TreasurySources } from "./treasury-sources";
import { createTtlCache } from "./ttl-cache";

/** Server-side cache per address and network (brief: about 60 seconds). */
export const DASHBOARD_TTL_MS = 60_000;
/** Reading a Squads vault takes several RPC calls on a public endpoint: give up after this. */
export const STATUS_TIMEOUT_MS = 25_000;

const dashboards = createTtlCache<DashboardRun>({ ttlMs: DASHBOARD_TTL_MS, now: Date.now });
const sourcesOnly = createTtlCache<TreasurySources>({ ttlMs: DASHBOARD_TTL_MS, now: Date.now });
const statuses = createTtlCache<Promise<TreasuryStatus>>({ ttlMs: DASHBOARD_TTL_MS, now: Date.now });

const cacheKey = (address: string, network: SolanaNetwork) => `${network}:${address}`;

const serverDeps = (network: SolanaNetwork) => ({
  coingecko: createServerCoinGeckoClient(),
  solana: createServerSolanaRpc(network),
  now: Date.now,
});

/**
 * The dashboard for a treasury: one fetch per address and network per minute,
 * shared by every viewer. Reuses sources the rules read in the last minute.
 */
export function getCachedDashboard(address: string, network: SolanaNetwork): DashboardRun {
  const key = cacheKey(address, network);
  return dashboards.get(key, () => getDashboard(serverDeps(network), { address, network }, sourcesOnly.peek(key)));
}

/**
 * The raw reads about a treasury (holdings, transfers, price history) for the
 * rules: the dashboard's own when it ran in the last minute, else a lighter
 * read of just these, cached the same way.
 */
export function getCachedSources(address: string, network: SolanaNetwork): TreasurySources {
  const key = cacheKey(address, network);
  const run = dashboards.peek(key);
  if (run) return run.sources;
  const deps: SourcesDeps = serverDeps(network);
  return sourcesOnly.get(key, () => loadTreasurySources(deps, { address, network }));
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
