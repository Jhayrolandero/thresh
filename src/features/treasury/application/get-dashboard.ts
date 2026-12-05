import type { CoinGeckoClient } from "../data/coingecko/coingecko-client";
import type { SolanaRpc } from "../data/solana/solana-rpc";
import { NATIVE_SOL_ADDRESS, WRAPPED_SOL_MINT, isStablecoin } from "../domain/coin-mints";
import type { CoinNews } from "../domain/news-feed";
import type { PoolDepth } from "../domain/pool-depth";
import { holdingLabel, topHoldings } from "../domain/portfolio";
import type { SolanaNetwork } from "../domain/solana-account";
import { failed, unavailable, type TileResult } from "../domain/tile-result";
import {
  DEVNET_UNAVAILABLE,
  HOLDINGS_LISTED,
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
import type { HoldingsDeps, HoldingsSnapshot } from "./holdings-source";
import { DASHBOARD_LIMITS, answered, chartHoldings, loadTreasurySources, observed, type TreasurySources } from "./treasury-sources";

export { DASHBOARD_LIMITS } from "./treasury-sources";

export type DashboardDeps = HoldingsDeps & {
  coingecko: Pick<
    CoinGeckoClient,
    | "getWalletBalances"
    | "getWalletTransfers"
    | "getSimplePrices"
    | "getMarketChart"
    | "getNews"
    | "getGlobal"
    | "getGlobalMarketCap24h"
    | "getTrending"
    | "getTokenPools"
    | "getTokenImages"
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
  /** The raw reads behind the tiles: the rules are checked on the same data. */
  sources: TreasurySources;
};

/**
 * Starts every source at once and returns a promise per tile. Sources that
 * several tiles need are asked once (holdings, the 30-day transfers). A tile
 * never rejects: a source that fails turns its tiles into error results and
 * leaves the rest alone.
 */
export function getDashboard(
  deps: DashboardDeps,
  { address, network }: { address: string; network: SolanaNetwork },
  sources: TreasurySources = loadTreasurySources(deps, { address, network }),
): DashboardRun {
  const nowMs = sources.fetchedAt;
  const cg = deps.coingecko;
  const { holdings, transfers, transferPrices } = sources;

  const market = Promise.allSettled([cg.getGlobal(), cg.getTrending(), cg.getGlobalMarketCap24h()]);
  const charts = sources.charts();
  const pools = network === "mainnet" ? observed(holdings.then((h) => loadPools(cg, h, network))) : null;
  const news = observed(holdings.then((h) => loadNews(cg, h, network)));
  const images = observed(holdings.then((h) => loadHoldingImages(cg, h)));

  const tiles: DashboardTiles = {
    totalValue: settle(async () => totalValueTile(await holdings)),
    valueHistory: settle(async () => {
      const snapshot = await holdings;
      return valueHistoryTile(snapshot, await charts, chartHoldings(snapshot), nowMs);
    }),
    stableShare: settle(async () => stableShareTile(await holdings, network)),
    holdings: settle(async () => {
      const snapshot = await holdings;
      return holdingsTile(snapshot, await images);
    }),
    moneyFlow: settle(async () => {
      if (!transfers || !transferPrices) return unavailable(DEVNET_UNAVAILABLE);
      return moneyFlowTile(await transfers, await transferPrices, nowMs);
    }),
    market: settle(async () => {
      const [global, trending, marketCap] = await market;
      if (global.status === "rejected") throw global.reason;
      const snapshot = await holdings.catch(() => null);
      const held = new Map(await images.catch(() => new Map<string, string>()));
      return marketTile(
        global.value,
        trending.status === "fulfilled" ? trending.value : null,
        snapshot,
        marketCap.status === "fulfilled" ? marketCap.value : null,
        held,
      );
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
  return { address, network, fetchedAt: nowMs, tiles, sources };
}

/** Runs a tile builder; a throw becomes that tile's error result. */
async function settle<T>(build: () => Promise<TileResult<T>>): Promise<TileResult<T>> {
  try {
    return await build();
  } catch (error) {
    return failed(describeFailure(error));
  }
}

async function loadPools(
  cg: DashboardDeps["coingecko"],
  snapshot: HoldingsSnapshot,
  network: SolanaNetwork,
): Promise<Map<string, PoolDepth[]>> {
  const candidates = topHoldings(snapshot.holdings, DASHBOARD_LIMITS.poolCoins, (h) => !isStablecoin(network, h.tokenAddress));
  return loadTokenPools(cg, candidates);
}

/**
 * The pools of each holding, by token address (one CoinGecko call each; native SOL is asked by its wrapped
 * mint). A coin whose call failed is left out; throws the first failure when none answered.
 */
export async function loadTokenPools(
  cg: Pick<DashboardDeps["coingecko"], "getTokenPools">,
  holdings: HoldingsSnapshot["holdings"],
): Promise<Map<string, PoolDepth[]>> {
  const results = await Promise.allSettled(
    holdings.map(
      async (h) =>
        [h.tokenAddress, await cg.getTokenPools(h.tokenAddress === NATIVE_SOL_ADDRESS ? WRAPPED_SOL_MINT : h.tokenAddress)] as const,
    ),
  );
  return new Map(holdings.length === 0 ? [] : answered(results));
}

/** Icons are optional: a slow or failed image read gives no images, never a failed tile. */
const IMAGES_TIMEOUT_MS = 5000;

/** Image URLs of the listed holdings, by the holding's token address, in one call. Never rejects. */
async function loadHoldingImages(cg: DashboardDeps["coingecko"], snapshot: HoldingsSnapshot): Promise<Map<string, string>> {
  const listed = topHoldings(snapshot.holdings, HOLDINGS_LISTED).map((h) => h.tokenAddress);
  // CoinGecko lists native SOL by its wrapped mint.
  const mintOf = (address: string) => (address === NATIVE_SOL_ADDRESS ? WRAPPED_SOL_MINT : address);
  try {
    const byMint = await Promise.race([
      cg.getTokenImages(listed.map(mintOf)),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("images timed out")), IMAGES_TIMEOUT_MS)),
    ]);
    return new Map(listed.flatMap((address) => (byMint.has(mintOf(address)) ? [[address, byMint.get(mintOf(address))!] as const] : [])));
  } catch {
    return new Map();
  }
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
