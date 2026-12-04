import { isStablecoin } from "../domain/coin-mints";
import { formatAge } from "../domain/age";
import type { MarketSummary } from "../domain/market-summary";
import { pickTrending, type TrendingPick } from "../domain/market-today";
import { dailyFlow, largestPaymentOut, moneyFlow, type DayFlow, type LargestPayment, type MoneyFlow, type PriceByToken } from "../domain/money-flow";
import { latestNews, type CoinNews } from "../domain/news-feed";
import { latestPaymentsOut, type PaymentOut } from "../domain/payments";
import type { PoolDepth } from "../domain/pool-depth";
import {
  holdingLabel,
  holdingShares,
  stableShare,
  weightedChange24hPct,
  type HoldingShare,
  type StableShare,
} from "../domain/portfolio";
import type { PricePoint } from "../domain/price";
import { sellEverythingCost, type SellCost } from "../domain/sell-cost";
import type { SolanaNetwork } from "../domain/solana-account";
import { ok, unavailable, type TileResult } from "../domain/tile-result";
import type { TrendingCoin } from "../domain/trending-coin";
import { RANGES, RANGE_DAYS, valueSeries, type Range, type ValueSeries } from "../domain/value-history";
import type { TransferWindow } from "../data/coingecko/transfer-window";
import type { HoldingsSnapshot } from "./holdings-source";

// ---- what each tile shows (the presentation reads these) ----

export type TotalValueData = { totalUsd: number; change24hPct: number | null; holdingCount: number };
export type ValueHistoryData = { series: Record<Range, ValueSeries | null> };
export type StableShareData = StableShare & { totalUsd: number };
/** A listed holding: its share, and CoinGecko's image for the token when there is one. */
export type ListedHolding = HoldingShare & { imageUrl: string | null };
export type HoldingsData = {
  count: number;
  top: ListedHolding[];
  /** Combined share of the priced holdings that are not in top. */
  restSharePct: number;
  /** Holdings counted but not listed. */
  moreCount: number;
};
export type MoneyFlowData = MoneyFlow & {
  transferCount: number;
  truncated: boolean;
  /** The 30 days as rolling 24-hour buckets, oldest first. */
  daily: DayFlow[];
  /** The biggest priced payment out; null when none went out. */
  largest: LargestPayment | null;
};
/** A coin the treasury holds, with its 24h price change. */
export type HeldCoinMove = { tokenAddress: string; label: string; change24hPct: number | null; imageUrl: string | null };
export type MarketData = {
  marketCapChange24hPct: number | null;
  trending: TrendingPick | null;
  /** Total crypto market cap, hourly over 24h; null when the chart could not be read. */
  marketCapSeries: number[] | null;
  /** The largest coins held, with how each moved in 24h. */
  heldCoins: HeldCoinMove[];
};
export type SellCostData = SellCost;
export type NewsEntry = { title: string; url: string; sourceName: string | null; symbol: string; age: string };
export type NewsData = { items: NewsEntry[] };
export type NoticedPayment = PaymentOut & { age: string };
export type NoticedData = { payments: NoticedPayment[]; windowDays: number; truncated: boolean };

export const DEVNET_UNAVAILABLE = "Not available on devnet: CoinGecko has no onchain data for it.";
export const TRANSFER_WINDOW_DAYS = 30;
/** Coins the Holdings tile lists (and fetches images for). */
export const HOLDINGS_LISTED = 8;
const PAYMENTS_LISTED = 5;
const NEWS_LISTED = 3;
/** Held coins shown as chips on the Market tile. */
export const MARKET_HELD_LISTED = 3;

// ---- pure builders: resolved sources in, one tile out ----

export function totalValueTile(snapshot: HoldingsSnapshot): TileResult<TotalValueData> {
  return ok({
    totalUsd: snapshot.totalValueUsd,
    change24hPct: weightedChange24hPct(snapshot.holdings),
    holdingCount: snapshot.holdingCount,
  });
}

export function valueHistoryTile(
  snapshot: HoldingsSnapshot,
  charts: ReadonlyMap<string, PricePoint[]>,
  candidates: HoldingsSnapshot["holdings"],
  nowMs: number,
): TileResult<ValueHistoryData> {
  const coins = candidates.map((h) => ({
    amount: h.balance,
    valueUsd: h.valueUsd ?? 0,
    prices: (h.coingeckoCoinId && charts.get(h.coingeckoCoinId)) || [],
  }));
  const series = Object.fromEntries(
    RANGES.map((range) => [
      range,
      valueSeries(coins, { endMs: nowMs, days: RANGE_DAYS[range], totalValueUsd: snapshot.totalValueUsd }),
    ]),
  ) as Record<Range, ValueSeries | null>;
  if (RANGES.every((range) => series[range] === null)) return unavailable("No price history for these holdings.");
  return ok({ series });
}

export function stableShareTile(snapshot: HoldingsSnapshot, network: SolanaNetwork): TileResult<StableShareData> {
  const share = stableShare(snapshot.holdings, network, snapshot.totalValueUsd);
  return ok({ ...share, totalUsd: snapshot.totalValueUsd });
}

/** images: token address to image URL; a coin without one shows a colour square. */
export function holdingsTile(snapshot: HoldingsSnapshot, images: ReadonlyMap<string, string> = new Map()): TileResult<HoldingsData> {
  const shares = holdingShares(snapshot.holdings, snapshot.totalValueUsd);
  const top = shares.slice(0, HOLDINGS_LISTED).map((s) => ({ ...s, imageUrl: images.get(s.tokenAddress) ?? null }));
  const restSharePct = shares.slice(HOLDINGS_LISTED).reduce((sum, s) => sum + s.sharePct, 0);
  return ok({
    count: snapshot.holdingCount,
    top,
    restSharePct,
    moreCount: Math.max(0, snapshot.holdingCount - top.length),
  });
}

export function moneyFlowTile(window: TransferWindow, prices: PriceByToken, nowMs: number): TileResult<MoneyFlowData> {
  const flow = moneyFlow(window.transfers, prices);
  return ok({
    ...flow,
    transferCount: window.transfers.length,
    truncated: window.truncated,
    daily: dailyFlow(window.transfers, prices, nowMs, TRANSFER_WINDOW_DAYS),
    largest: largestPaymentOut(window.transfers, prices),
  });
}

export function marketTile(
  market: MarketSummary,
  trending: TrendingCoin[] | null,
  snapshot: HoldingsSnapshot | null,
  marketCap: PricePoint[] | null = null,
  images: ReadonlyMap<string, string> = new Map(),
): TileResult<MarketData> {
  const held = new Set((snapshot?.holdings ?? []).flatMap((h) => (h.coingeckoCoinId ? [h.coingeckoCoinId] : [])));
  return ok({
    marketCapChange24hPct: market.marketCapChange24hPct,
    trending: trending ? pickTrending(trending, held) : null,
    marketCapSeries: marketCap && marketCap.length > 1 ? marketCap.map((p) => p.priceUsd) : null,
    heldCoins: snapshot
      ? holdingShares(snapshot.holdings, snapshot.totalValueUsd)
          .slice(0, MARKET_HELD_LISTED)
          .map((s) => ({ tokenAddress: s.tokenAddress, label: s.label, change24hPct: s.change24hPct, imageUrl: images.get(s.tokenAddress) ?? null }))
      : [],
  });
}

export function sellCostTile(
  snapshot: HoldingsSnapshot,
  pools: ReadonlyMap<string, PoolDepth[]>,
  network: SolanaNetwork,
): TileResult<SellCostData> {
  const cost = sellEverythingCost(
    snapshot.holdings.map((h) => ({
      tokenAddress: h.tokenAddress,
      label: holdingLabel(h),
      valueUsd: h.valueUsd ?? 0,
      stable: isStablecoin(network, h.tokenAddress),
      pools: pools.get(h.tokenAddress) ?? null,
    })),
    snapshot.totalValueUsd,
  );
  return cost ? ok(cost) : unavailable("Not enough pool data to estimate this.");
}

export function newsTile(perCoin: CoinNews[], nowMs: number): TileResult<NewsData> {
  const items = latestNews(perCoin, NEWS_LISTED).map((n) => ({
    title: n.title,
    url: n.url,
    sourceName: n.sourceName,
    symbol: n.symbol,
    age: formatAge(Date.parse(n.postedAt), nowMs),
  }));
  return ok({ items });
}

export function noticedTile(window: TransferWindow, prices: PriceByToken, nowMs: number): TileResult<NoticedData> {
  const payments = latestPaymentsOut(window.transfers, prices, { complete: !window.truncated }, PAYMENTS_LISTED);
  return ok({
    payments: payments.map((p) => ({ ...p, age: formatAge(Date.parse(p.at), nowMs) })),
    windowDays: TRANSFER_WINDOW_DAYS,
    truncated: window.truncated,
  });
}
