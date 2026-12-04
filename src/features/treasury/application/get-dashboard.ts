import type { CoinGeckoClient } from "../data/coingecko/coingecko-client";
import { MAX_TRANSFER_WINDOW_SECONDS } from "../data/coingecko/coingecko-client";
import { fetchTransferWindow } from "../data/coingecko/transfer-window";
import type { SolanaRpc } from "../data/solana/solana-rpc";
import { NATIVE_SOL_ADDRESS, STABLECOIN_COIN_IDS, WRAPPED_SOL_MINT, isStablecoin } from "../domain/coin-mints";
import type { PriceByToken } from "../domain/money-flow";
import type { CoinNews } from "../domain/news-feed";
import type { PoolDepth } from "../domain/pool-depth";
import { holdingLabel, priceByToken, topHoldings } from "../domain/portfolio";
import type { PricePoint } from "../domain/price";
import type { TransferWindow } from "../data/coingecko/transfer-window";
import type { SolanaNetwork } from "../domain/solana-account";
import { failed, unavailable, type TileResult } from "../domain/tile-result";
import {
  DEVNET_UNAVAILABLE,
  holdingsTile,
  marketTile,
  moneyFlowTile,
  newsTile,
  noticedTile,
  sellCostTile,
  stableShareTile,
  totalValueTile,
  valueHistoryTile,
  type HoldingsData,
  type MarketData,
  type MoneyFlowData,
  type NewsData,
  type NoticedData,
  type SellCostData,
  type StableShareData,
  type TotalValueData,
  type ValueHistoryData,
} from "./dashboard-tiles";
import { describeFailure } from "./failure-message";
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

export type DashboardDeps = HoldingsDeps & {
  coingecko: Pick<
    CoinGeckoClient,
    | "getWalletBalances"
    | "getWalletTransfers"
    | "getSimplePrices"
    | "getMarketChart"
    | "getNews"
    | "getGlobal"
    | "getTrending"
    | "getTokenPools"
  >;
  solana: Pick<SolanaRpc, "getBalance" | "getTokenBalances">;
  /** Unix milliseconds. */
  now: () => number;
};

/** One result per tile; a tile whose source failed carries its own error. */
export type DashboardTiles = {
  totalValue: Promise<TileResult<TotalValueData>>;
  valueHistory: Promise<TileResult<ValueHistoryData>>;
  stableShare: Promise<TileResult<StableShareData>>;
  holdings: Promise<TileResult<HoldingsData>>;
  moneyFlow: Promise<TileResult<MoneyFlowData>>;
  market: Promise<TileResult<MarketData>>;
  sellCost: Promise<TileResult<SellCostData>>;
  news: Promise<TileResult<NewsData>>;
  noticed: Promise<TileResult<NoticedData>>;
};

export type DashboardRun = {
  address: string;
  network: SolanaNetwork;
  /** Unix milliseconds: when the sources were asked. */
  fetchedAt: number;
  tiles: DashboardTiles;
};

/**
 * Starts every source at once and returns a promise per tile. Sources that
 * several tiles need are asked once (holdings, the 30-day transfers). A tile
 * never rejects: a source that fails turns its tiles into error results and
 * leaves the rest alone.
 */
export function getDashboard(deps: DashboardDeps, { address, network }: { address: string; network: SolanaNetwork }): DashboardRun {
  const nowMs = deps.now();
  const cg = deps.coingecko;
  const onMainnet = network === "mainnet";

  const holdings = observed(loadHoldings(deps, address, network));
  const transfers = onMainnet
    ? observed(fetchTransferWindow(cg, address, {
        from: Math.floor(nowMs / 1000) - MAX_TRANSFER_WINDOW_SECONDS,
        to: Math.floor(nowMs / 1000),
        maxPages: DASHBOARD_LIMITS.transferPages,
      }))
    : null;
  const transferPrices = transfers
    ? observed(Promise.all([holdings, transfers]).then(([h, window]) => loadTransferPrices(cg, h, window)))
    : null;
  const market = Promise.allSettled([cg.getGlobal(), cg.getTrending()]);
  const charts = observed(holdings.then((h) => loadCharts(cg, h)));
  const pools = onMainnet ? observed(holdings.then((h) => loadPools(cg, h, network))) : null;
  const news = observed(holdings.then((h) => loadNews(cg, h, network)));

  const tiles: DashboardTiles = {
    totalValue: settle(async () => totalValueTile(await holdings)),
    valueHistory: settle(async () => {
      const snapshot = await holdings;
      return valueHistoryTile(snapshot, await charts, chartHoldings(snapshot), nowMs);
    }),
    stableShare: settle(async () => stableShareTile(await holdings, network)),
    holdings: settle(async () => holdingsTile(await holdings)),
    moneyFlow: settle(async () => {
      if (!transfers || !transferPrices) return unavailable(DEVNET_UNAVAILABLE);
      return moneyFlowTile(await transfers, await transferPrices);
    }),
    market: settle(async () => {
      const [global, trending] = await market;
      if (global.status === "rejected") throw global.reason;
      const snapshot = await holdings.catch(() => null);
      return marketTile(global.value, trending.status === "fulfilled" ? trending.value : null, snapshot);
    }),
    sellCost: settle(async () => {
      if (!pools) return unavailable(DEVNET_UNAVAILABLE);
      return sellCostTile(await holdings, await pools, network);
    }),
    news: settle(async () => newsTile(await news, nowMs)),
    noticed: settle(async () => {
      if (!transfers || !transferPrices) return unavailable(DEVNET_UNAVAILABLE);
      return noticedTile(await transfers, await transferPrices, nowMs);
    }),
  };
  return { address, network, fetchedAt: nowMs, tiles };
}

/**
 * A source several tiles wait on may fail before some of them look at it:
 * mark it handled, so that never surfaces as an unhandled rejection. Each tile
 * still sees the failure when it awaits the source.
 */
function observed<T>(source: Promise<T>): Promise<T> {
  source.catch(() => undefined);
  return source;
}

/** Holdings whose price history is read: the largest by value that CoinGecko lists. */
function chartHoldings(snapshot: HoldingsSnapshot): HoldingsSnapshot["holdings"] {
  return topHoldings(snapshot.holdings, DASHBOARD_LIMITS.chartCoins, (h) => h.coingeckoCoinId !== null);
}

/** Runs a tile builder; a throw becomes that tile's error result. */
async function settle<T>(build: () => Promise<TileResult<T>>): Promise<TileResult<T>> {
  try {
    return await build();
  } catch (error) {
    return failed(describeFailure(error));
  }
}

/** Results of per-coin calls: the ones that answered. Throws the first failure when none did. */
function answered<T>(results: PromiseSettledResult<T>[]): T[] {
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
  cg: DashboardDeps["coingecko"],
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

async function loadCharts(cg: DashboardDeps["coingecko"], snapshot: HoldingsSnapshot): Promise<Map<string, PricePoint[]>> {
  const coinIds = [
    ...new Set(chartHoldings(snapshot).flatMap((h) => (h.coingeckoCoinId ? [h.coingeckoCoinId] : []))),
  ];
  const results = await Promise.allSettled(
    coinIds.map(async (id) => [id, await cg.getMarketChart(id, DASHBOARD_LIMITS.chartDays)] as const),
  );
  return new Map(answered(results));
}

async function loadPools(
  cg: DashboardDeps["coingecko"],
  snapshot: HoldingsSnapshot,
  network: SolanaNetwork,
): Promise<Map<string, PoolDepth[]>> {
  const candidates = topHoldings(snapshot.holdings, DASHBOARD_LIMITS.poolCoins, (h) => !isStablecoin(network, h.tokenAddress));
  const results = await Promise.allSettled(
    candidates.map(
      async (h) =>
        [h.tokenAddress, await cg.getTokenPools(h.tokenAddress === NATIVE_SOL_ADDRESS ? WRAPPED_SOL_MINT : h.tokenAddress)] as const,
    ),
  );
  return new Map(candidates.length === 0 ? [] : answered(results));
}

async function loadNews(cg: DashboardDeps["coingecko"], snapshot: HoldingsSnapshot, network: SolanaNetwork): Promise<CoinNews[]> {
  const listed = (h: HoldingsSnapshot["holdings"][number]) => h.coingeckoCoinId !== null;
  // Stablecoins make little news: ask about them only when nothing else is held.
  let coins = topHoldings(snapshot.holdings, DASHBOARD_LIMITS.newsCoins, (h) => listed(h) && !isStablecoin(network, h.tokenAddress));
  if (coins.length === 0) coins = topHoldings(snapshot.holdings, DASHBOARD_LIMITS.newsCoins, listed);
  const results = await Promise.allSettled(
    coins.map(async (h) => ({ symbol: holdingLabel(h), items: await cg.getNews({ coinId: h.coingeckoCoinId ?? undefined }) })),
  );
  return coins.length === 0 ? [] : answered(results);
}
