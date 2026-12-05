import type { CoinGeckoClient } from "@/features/treasury/data/coingecko/coingecko-client";
import { priceChangePct, type PricePoint } from "@/features/treasury/domain/price";
import type { CoinMatch } from "@/features/treasury/domain/solana-token";

import { pickCoin } from "../domain/coin-pick";
import type { OnboardStep, OnboardToolName } from "../domain/onboarding";
import { DEVNET_MARKET_LABEL } from "../domain/onboarding-copy";
import { describeCoinMarket, describeMarketOverview, describeNews } from "../domain/step-text";

/** What the market tools read: CoinGecko's search, prices, history, news, global numbers and trending. */
export type MarketClient = Pick<CoinGeckoClient, "searchCoins" | "getSimplePrices" | "getMarketChart" | "getNews" | "getGlobal" | "getTrending">;

/** Coins per coin_market call: each costs one history call. */
export const MAX_COINS = 3;
/** Headlines per coin_news call. */
export const MAX_NEWS = 5;
const TRENDING_SHOWN = 5;
const DAY_MS = 24 * 60 * 60 * 1000;
/** 30 days of history cover the 24h, 7d and 30d moves in one call per coin. */
const HISTORY_DAYS = 30;
const MAX_QUERY = 60;

/** The session's row runner: one row per id, running then done or failed. */
export type TrackRow = <T>(
  row: { id: string; tool: OnboardToolName; target?: string; by: OnboardStep["by"]; dataSource?: OnboardStep["dataSource"] },
  run: () => Promise<T>,
  describe: (value: T) => string,
) => Promise<T>;

const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;
const roundOrNull = (n: number | null) => (n === null ? null : round(n));
const clean = (names: readonly string[]) => [...new Set(names.map((n) => n.trim().slice(0, MAX_QUERY)).filter(Boolean))];

type Unmatched =
  | { query: string; status: "ambiguous"; options: { name: string; symbol: string; rank: number | null }[]; note: string }
  | { query: string; status: "not_found"; didYouMean: { name: string; symbol: string }[]; note: string };

const option = (c: CoinMatch) => ({ name: c.name, symbol: c.symbol, rank: c.rank });

/**
 * The read-only market tools behind coin_market, coin_news and market_overview. Any coin CoinGecko
 * lists, held or not. The label (a devnet treasury) rides in every result, so the answer says its
 * prices are mainnet ones. Each call is one row with the CoinGecko mark.
 */
export function createMarketReads({ cg, track, now, devnet }: { cg: MarketClient; track: TrackRow; now: () => number; devnet: () => Promise<boolean> }) {
  /** Asked per result: a web chat learns a treasury is on devnet only once it has inspected it (see the session's onDevnet). */
  const labelNow = async () => ((await devnet()) ? { label: DEVNET_MARKET_LABEL } : {});

  /** A name or ticker as one coin, or why not (several coins, or none). */
  async function resolve(query: string): Promise<{ coin: CoinMatch } | { unmatched: Unmatched }> {
    const pick = pickCoin(query, await cg.searchCoins(query));
    if (pick.status === "found") return { coin: pick.coin };
    if (pick.status === "ambiguous") {
      return { unmatched: { query, status: "ambiguous", options: pick.coins.map(option), note: "Several coins share this name. Name the options and ask which one; quote no price." } };
    }
    return {
      unmatched: { query, status: "not_found", didYouMean: pick.suggestions.map((c) => ({ name: c.name, symbol: c.symbol })), note: "No coin has exactly this name or ticker. Say so, offer didYouMean, quote no price." },
    };
  }

  async function readCoins(queries: string[]) {
    const resolved = await Promise.all(queries.map(async (query) => ({ query, ...(await resolve(query)) })));
    const unmatched = resolved.flatMap((r) => ("unmatched" in r ? [r.unmatched] : []));
    const coins = [...new Map(resolved.flatMap((r) => ("coin" in r ? [[r.coin.coinId, r.coin] as const] : []))).values()];
    if (coins.length === 0) return { coins: [], unmatched };

    const readAt = now();
    const [prices, charts] = await Promise.all([
      cg.getSimplePrices(coins.map((c) => c.coinId)),
      Promise.allSettled(coins.map((c) => cg.getMarketChart(c.coinId, HISTORY_DAYS))),
    ]);
    const priced = coins.flatMap((coin, i) => {
      const price = prices.find((p) => p.coinId === coin.coinId);
      if (!price) return [];
      const history: PricePoint[] | null = charts[i].status === "fulfilled" ? charts[i].value : null;
      return [
        {
          name: coin.name,
          symbol: coin.symbol,
          priceUsd: price.usd,
          change24hPct: roundOrNull(price.change24hPct),
          // null: the history could not be read or does not reach back that far; no number to give.
          change7dPct: history ? roundOrNull(priceChangePct(history, readAt - 7 * DAY_MS, DAY_MS)) : null,
          change30dPct: history ? roundOrNull(priceChangePct(history, readAt - 30 * DAY_MS, DAY_MS)) : null,
        },
      ];
    });
    const noPrice = coins.filter((c) => !prices.some((p) => p.coinId === c.coinId));
    const missing: Unmatched[] = noPrice.map((c) => ({ query: c.name, status: "not_found", didYouMean: [], note: "CoinGecko has no price for it right now. Quote no price." }));
    return { coins: priced, unmatched: [...unmatched, ...missing], asOf: new Date(readAt).toISOString() };
  }

  return {
    /** Price, 24h, 7d and 30d change for up to MAX_COINS coins the member named. */
    coinMarket(names: readonly string[], by: OnboardStep["by"]) {
      const queries = clean(names).slice(0, MAX_COINS);
      return track(
        { id: `market:${queries.join("|").toLowerCase()}`, tool: "coin_market", target: queries.join(", "), by, dataSource: "coingecko" },
        async () => ({ ...(await readCoins(queries)), ...(await labelNow()), note: "Live numbers from this call. A null change means CoinGecko's history could not give it: say it is unavailable, never estimate." }),
        (r) => describeCoinMarket(r.coins, r.unmatched.length),
      );
    },

    /** The latest few CoinGecko headlines about one coin. */
    coinNews(name: string, by: OnboardStep["by"]) {
      const query = clean([name])[0] ?? "";
      return track(
        { id: `news:${query.toLowerCase()}`, tool: "coin_news", target: query, by, dataSource: "coingecko" },
        async () => {
          const found = await resolve(query);
          if ("unmatched" in found) return { headlines: [], unmatched: found.unmatched, ...(await labelNow()) };
          const news = await cg.getNews({ coinId: found.coin.coinId });
          const headlines = news.slice(0, MAX_NEWS).map((n) => ({ title: n.title, source: n.sourceName, date: n.postedAt.slice(0, 10) }));
          return { coin: found.coin.name, headlines, ...(await labelNow()), note: headlines.length === 0 ? "CoinGecko has no recent news for this coin: say so." : "Headlines only, from CoinGecko's news; do not add details they do not state." };
        },
        (r) => describeNews(r.headlines.length),
      );
    },

    /** Whole-market numbers and what is trending. */
    marketOverview(by: OnboardStep["by"]) {
      return track(
        { id: "market:overview", tool: "market_overview", by, dataSource: "coingecko" },
        async () => {
          const [global, trending] = await Promise.all([cg.getGlobal(), cg.getTrending()]);
          return {
            totalMarketCapUsd: global.totalMarketCapUsd,
            marketCapChange24hPct: roundOrNull(global.marketCapChange24hPct),
            volume24hUsd: global.totalVolumeUsd,
            btcSharePct: roundOrNull(global.marketCapPercentage.btc ?? null),
            ethSharePct: roundOrNull(global.marketCapPercentage.eth ?? null),
            fearAndGreed: global.fearAndGreed,
            trending: trending.slice(0, TRENDING_SHOWN).map((c) => ({ name: c.name, symbol: c.symbol, change24hPct: roundOrNull(c.priceChange24hPct) })),
            ...(await labelNow()),
            note: "Live numbers from this call: answer from them (the market's 24h move, fear and greed, what is trending).",
          };
        },
        (r) => describeMarketOverview(r.totalMarketCapUsd, r.marketCapChange24hPct),
      );
    },
  };
}
