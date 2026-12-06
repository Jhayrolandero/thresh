import { describeFailure } from "@/features/treasury/application/failure-message";
import type { HoldingsSnapshot } from "@/features/treasury/application/holdings-source";
import { chartHoldings, type TreasurySources } from "@/features/treasury/application/treasury-sources";
import { DEVNET_UNAVAILABLE } from "@/features/treasury/application/dashboard-tiles";
import type { TransferWindow } from "@/features/treasury/data/coingecko/transfer-window";
import { NATIVE_SOL_ADDRESS, WRAPPED_SOL_MINT, isStablecoin } from "@/features/treasury/domain/coin-mints";
import type { PriceByToken } from "@/features/treasury/domain/money-flow";
import { latestPaymentsOut } from "@/features/treasury/domain/payments";
import { holdingLabel, weightedChange24hPct } from "@/features/treasury/domain/portfolio";
import { priceChangePct, type PricePoint } from "@/features/treasury/domain/price";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { valueSeries } from "@/features/treasury/domain/value-history";

import {
  known,
  unknown,
  type RuleSnapshot,
  type Section,
  type SnapshotCoin,
  type SnapshotHistory,
  type SnapshotHoldings,
  type SnapshotPayments,
} from "../domain/snapshot";

const DAY_MS = 24 * 60 * 60 * 1000;
const NO_HISTORY_NEEDED = "No 7-day price history was read for this check.";

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };
const settle = <T,>(promise: Promise<T>): Promise<Settled<T>> =>
  promise.then(
    (value) => ({ ok: true as const, value }),
    (error: unknown) => ({ ok: false as const, error }),
  );

/** A devnet coin has no real price (its balance is only valued at the mainnet price of the matching coin): a price level never reads it. */
const unitPrice = (priceUsd: number | null, network: SolanaNetwork): number | null => (network === "mainnet" ? priceUsd : null);

/** Pure: holdings as the rules see them, one entry per ticker, largest first. */
export function snapshotHoldings(snapshot: HoldingsSnapshot, network: SolanaNetwork): SnapshotHoldings {
  const total = snapshot.totalValueUsd;
  // Counted over every mint with a balance, priced or not, before anything is filtered: a lookalike token with no
  // price today may have one tomorrow, and the price watched must not move from one token to the other.
  // Native SOL and wrapped SOL are one asset (one price; swaps route through wrapped SOL), so a vault holding both is no clash.
  const mintsByTicker = new Map<string, Set<string>>();
  for (const h of snapshot.holdings) {
    const ticker = holdingLabel(h).toUpperCase();
    if (h.balance <= 0) continue;
    const asset = h.tokenAddress === NATIVE_SOL_ADDRESS ? WRAPPED_SOL_MINT : h.tokenAddress;
    mintsByTicker.set(ticker, (mintsByTicker.get(ticker) ?? new Set<string>()).add(asset));
  }
  const sharedTickers = new Set([...mintsByTicker].filter(([, assets]) => assets.size > 1).map(([symbol]) => symbol));
  const bySymbol = new Map<string, SnapshotCoin>();
  for (const h of snapshot.holdings) {
    if (h.valueUsd === null || h.valueUsd <= 0) continue;
    const symbol = holdingLabel(h).toUpperCase();
    const prev = bySymbol.get(symbol);
    const stable = isStablecoin(network, h.tokenAddress);
    if (!prev) {
      bySymbol.set(symbol, { symbol, valueUsd: h.valueUsd, priceUsd: unitPrice(h.priceUsd, network), sharePct: 0, stable, change24hPct: h.priceChange24hPct });
    } else {
      // Two tokens with one ticker: their value adds up; the larger one's price change speaks for both.
      const larger = h.valueUsd > prev.valueUsd;
      bySymbol.set(symbol, {
        symbol,
        valueUsd: prev.valueUsd + h.valueUsd,
        // The price of the larger position; a ticker that really is two assets is marked shared below and loses it.
        priceUsd: larger ? unitPrice(h.priceUsd, network) : prev.priceUsd,
        sharePct: 0,
        stable: prev.stable && stable,
        change24hPct: larger ? h.priceChange24hPct : prev.change24hPct,
      });
    }
  }
  const coins = [...bySymbol.values()]
    .map((c) => (sharedTickers.has(c.symbol) ? { ...c, priceUsd: null, tickerShared: true as const } : c))
    .map((c) => ({ ...c, sharePct: total > 0 ? (c.valueUsd / total) * 100 : 0 }))
    .sort((a, b) => b.valueUsd - a.valueUsd);
  // From the recognised mints, before grouping: another token sharing a stablecoin's ticker must not hide its value.
  const stableValueUsd = snapshot.holdings
    .filter((h) => h.valueUsd !== null && h.valueUsd > 0 && isStablecoin(network, h.tokenAddress))
    .reduce((sum, h) => sum + (h.valueUsd ?? 0), 0);
  return {
    totalValueUsd: total,
    holdingCount: snapshot.holdingCount,
    stableValueUsd,
    stableSharePct: total > 0 ? (stableValueUsd / total) * 100 : 0,
    change24hPct: weightedChange24hPct(snapshot.holdings),
    coins,
  };
}

/**
 * Pure: payments out in the 24 hours before nowMs, flagged new or known from
 * the whole 30-day window. When the transfer cap cut the window short, the
 * newest transfers were read: the day is complete only if they reach back
 * past its start.
 */
export function snapshotPayments(window: TransferWindow, prices: PriceByToken, nowMs: number): SnapshotPayments {
  const dayStart = nowMs - DAY_MS;
  const oldestRead = Math.min(...window.transfers.map((t) => Date.parse(t.blockTimestamp)));
  const complete = !window.truncated || oldestRead <= dayStart;
  const all = latestPaymentsOut(window.transfers, prices, { complete: !window.truncated }, window.transfers.length);
  const items = all
    .filter((p) => Date.parse(p.at) >= dayStart)
    .map((p) => ({
      at: p.at,
      token: (p.symbol?.trim() || shortenAddress(p.tokenAddress)).toUpperCase(),
      amountUsd: p.valueUsd,
      toAddress: p.toAddress,
      toNewAddress: p.firstToAddress,
    }));
  return { items, complete };
}

/** Pure: 7-day changes from the price history of the largest holdings. */
export function snapshotHistory(snapshot: HoldingsSnapshot, charts: ReadonlyMap<string, PricePoint[]>, nowMs: number): SnapshotHistory {
  const candidates = chartHoldings(snapshot);
  const series = valueSeries(
    candidates.map((h) => ({
      amount: h.balance,
      valueUsd: h.valueUsd ?? 0,
      prices: (h.coingeckoCoinId && charts.get(h.coingeckoCoinId)) || [],
    })),
    { endMs: nowMs, days: 7, totalValueUsd: snapshot.totalValueUsd },
  );
  const coinChange7dPct: Record<string, number> = {};
  for (const h of candidates) {
    const prices = h.coingeckoCoinId ? charts.get(h.coingeckoCoinId) : undefined;
    const change = prices ? priceChangePct(prices, nowMs - 7 * DAY_MS) : null;
    const symbol = holdingLabel(h).toUpperCase();
    if (change !== null && !(symbol in coinChange7dPct)) coinChange7dPct[symbol] = change;
  }
  return { change7dPct: series?.changePct ?? null, coinChange7dPct };
}

/**
 * The snapshot the rules are checked on, from the dashboard's own sources.
 * Price history is read only when a rule needs a 7-day signal. A source that
 * failed makes only the signals it backs "unknown", with the reason.
 */
export async function ruleSnapshotFrom(sources: TreasurySources, { needsHistory }: { needsHistory: boolean }): Promise<RuleSnapshot> {
  const [holdings, transfers, prices] = await Promise.all([
    settle(sources.holdings),
    sources.transfers ? settle(sources.transfers) : null,
    sources.transferPrices ? settle(sources.transferPrices) : null,
  ]);

  const holdingsSection: Section<SnapshotHoldings> = holdings.ok
    ? known(snapshotHoldings(holdings.value, sources.network))
    : unknown(describeFailure(holdings.error));

  let payments: RuleSnapshot["payments"];
  if (!transfers || !prices) payments = unknown(DEVNET_UNAVAILABLE);
  else if (!transfers.ok) payments = unknown(describeFailure(transfers.error));
  else if (!prices.ok) payments = unknown(describeFailure(prices.error));
  else payments = known(snapshotPayments(transfers.value, prices.value, sources.fetchedAt));

  let history: RuleSnapshot["history"] = unknown(NO_HISTORY_NEEDED);
  if (needsHistory) {
    if (!holdings.ok) history = unknown(describeFailure(holdings.error));
    else {
      const charts = await settle(sources.charts());
      history = charts.ok ? known(snapshotHistory(holdings.value, charts.value, sources.fetchedAt)) : unknown(describeFailure(charts.error));
    }
  }
  return { fetchedAt: sources.fetchedAt, holdings: holdingsSection, history, payments };
}
