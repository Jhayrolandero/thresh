import type { CoinGeckoClient } from "../data/coingecko/coingecko-client";
import { MAX_TRANSFER_WINDOW_SECONDS } from "../data/coingecko/coingecko-client";
import { fetchTransferWindow, type TransferWindow } from "../data/coingecko/transfer-window";
import { STABLECOIN_COIN_IDS } from "../domain/coin-mints";
import type { PriceByToken } from "../domain/money-flow";
import { priceByToken, topHoldings } from "../domain/portfolio";
import type { PricePoint } from "../domain/price";
import type { SolanaNetwork } from "../domain/solana-account";
import { loadHoldings, type HoldingsDeps, type HoldingsSnapshot } from "./holdings-source";

/** How much each source is asked for. Every coin costs one call, so each list is capped. */
export const DASHBOARD_LIMITS = {
  /** Largest holdings whose price history is read (one market-chart call each). */
  chartCoins: 10,
  /** Largest non-stable holdings whose pools are read (one call each). */
  poolCoins: 8,
  /** Largest holdings whose news is read (one call each). */
  newsCoins: 3,
  /** Transfer pages (100 each) read for the 30-day window. */
  transferPages: 5,
  /** History fetched per coin: one 90-day call covers the 7D, 30D and 90D views. */
  chartDays: 90,
} as const;

export type SourcesDeps = HoldingsDeps & {
  coingecko: Pick<CoinGeckoClient, "getWalletBalances" | "getSimplePrices" | "getWalletTransfers" | "getMarketChart">;
  /** Unix milliseconds. */
  now: () => number;
};

/**
 * The raw reads about one treasury that both the dashboard tiles and the rules
 * use: holdings, the 30-day transfers and their prices, and price history.
 * Started at once (history on first use), each a promise; a failed source
 * fails only what reads it.
 */
export type TreasurySources = {
  address: string;
  network: SolanaNetwork;
  /** Unix milliseconds: when the sources were asked. */
  fetchedAt: number;
  holdings: Promise<HoldingsSnapshot>;
  /** null on devnet: CoinGecko has no onchain data there. */
  transfers: Promise<TransferWindow> | null;
  transferPrices: Promise<PriceByToken> | null;
  /** Price history of the largest holdings, by CoinGecko coin id. Asked for on the first call. */
  charts: () => Promise<Map<string, PricePoint[]>>;
};

export function loadTreasurySources(deps: SourcesDeps, { address, network }: { address: string; network: SolanaNetwork }): TreasurySources {
  const fetchedAt = deps.now();
  const cg = deps.coingecko;
  const holdings = observed(loadHoldings(deps, address, network));
  const transfers =
    network === "mainnet"
      ? observed(
          fetchTransferWindow(cg, address, {
            from: Math.floor(fetchedAt / 1000) - MAX_TRANSFER_WINDOW_SECONDS,
            to: Math.floor(fetchedAt / 1000),
            maxPages: DASHBOARD_LIMITS.transferPages,
          }),
        )
      : null;
  const transferPrices = transfers
    ? observed(Promise.all([holdings, transfers]).then(([h, window]) => loadTransferPrices(cg, h, window)))
    : null;
  let charts: Promise<Map<string, PricePoint[]>> | null = null;
  return {
    address,
    network,
    fetchedAt,
    holdings,
    transfers,
    transferPrices,
    charts: () => (charts ??= observed(holdings.then((h) => loadCharts(cg, h)))),
  };
}

/**
 * A source several readers wait on may fail before some of them look at it:
 * mark it handled, so that never surfaces as an unhandled rejection. Each
 * reader still sees the failure when it awaits the source.
 */
export function observed<T>(source: Promise<T>): Promise<T> {
  source.catch(() => undefined);
  return source;
}

/** Holdings whose price history is read: the largest by value that CoinGecko lists. */
export function chartHoldings(snapshot: HoldingsSnapshot): HoldingsSnapshot["holdings"] {
  return topHoldings(snapshot.holdings, DASHBOARD_LIMITS.chartCoins, (h) => h.coingeckoCoinId !== null);
}

/** Results of per-coin calls: the ones that answered. Throws the first failure when none did. */
export function answered<T>(results: PromiseSettledResult<T>[]): T[] {
  const values = results.flatMap((r) => (r.status === "fulfilled" ? [r.value] : []));
  const firstFailure = results.find((r): r is PromiseRejectedResult => r.status === "rejected");
  if (values.length === 0 && firstFailure) throw firstFailure.reason;
  return values;
}

/**
 * Prices for valuing transfers: the held tokens' prices, plus today's price of
 * any stablecoin that was moved but is no longer held (it would otherwise be
 * left out of the dollars). If that extra lookup fails, those transfers stay unpriced.
 */
async function loadTransferPrices(
  cg: SourcesDeps["coingecko"],
  snapshot: HoldingsSnapshot,
  window: TransferWindow,
): Promise<PriceByToken> {
  const prices = priceByToken(snapshot.holdings);
  const missing = new Map<string, string>();
  for (const t of window.transfers) {
    const coinId = STABLECOIN_COIN_IDS[t.tokenAddress];
    if (coinId && !prices.has(t.tokenAddress)) missing.set(t.tokenAddress, coinId);
  }
  if (missing.size === 0) return prices;
  try {
    const found = new Map((await cg.getSimplePrices([...new Set(missing.values())])).map((p) => [p.coinId, p.usd]));
    for (const [mint, coinId] of missing) {
      const usd = found.get(coinId);
      if (usd !== undefined) prices.set(mint, usd);
    }
  } catch {
    // Left unpriced: the tiles count those transfers instead of guessing.
  }
  return prices;
}

async function loadCharts(cg: SourcesDeps["coingecko"], snapshot: HoldingsSnapshot): Promise<Map<string, PricePoint[]>> {
  const coinIds = [
    ...new Set(chartHoldings(snapshot).flatMap((h) => (h.coingeckoCoinId ? [h.coingeckoCoinId] : []))),
  ];
  const results = await Promise.allSettled(
    coinIds.map(async (id) => [id, await cg.getMarketChart(id, DASHBOARD_LIMITS.chartDays)] as const),
  );
  return new Map(answered(results));
}
