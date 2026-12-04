import { z } from "zod";

import type { MarketSummary } from "../../../domain/market-summary";
import type { CoinPrice, PricePoint } from "../../../domain/price";
import type { TrendingCoin } from "../../../domain/trending-coin";

// ---- /simple/price?vs_currencies=usd&include_24hr_change=true
export const simplePriceDto = z.record(
  z.string(),
  z.object({ usd: z.number(), usd_24h_change: z.number().nullable().optional() }),
);

/** Ids CoinGecko does not know are simply absent from its response, so absent here too. */
export function toCoinPrices(dto: z.infer<typeof simplePriceDto>): CoinPrice[] {
  return Object.entries(dto).map(([coinId, p]) => ({
    coinId,
    usd: p.usd,
    change24hPct: p.usd_24h_change ?? null,
  }));
}

// ---- /coins/{id}/market_chart?vs_currency=usd
export const marketChartDto = z.object({
  prices: z.array(z.tuple([z.number(), z.number()])),
});

export function toPricePoints(dto: z.infer<typeof marketChartDto>): PricePoint[] {
  return dto.prices.map(([timestamp, priceUsd]) => ({ timestamp, priceUsd }));
}

// ---- /global
export const globalDto = z.object({
  data: z.object({
    active_cryptocurrencies: z.number().optional(),
    total_market_cap: z.object({ usd: z.number() }),
    total_volume: z.object({ usd: z.number() }),
    market_cap_percentage: z.record(z.string(), z.number()),
    market_cap_change_percentage_24h_usd: z.number().nullable().optional(),
    updated_at: z.number(),
    fear_and_greed_index: z.object({ value: z.number(), sentiment: z.string() }).nullable().optional(),
  }),
});

export function toMarketSummary(dto: z.infer<typeof globalDto>): MarketSummary {
  const d = dto.data;
  return {
    totalMarketCapUsd: d.total_market_cap.usd,
    totalVolumeUsd: d.total_volume.usd,
    marketCapChange24hPct: d.market_cap_change_percentage_24h_usd ?? null,
    marketCapPercentage: d.market_cap_percentage,
    activeCryptocurrencies: d.active_cryptocurrencies ?? null,
    updatedAt: d.updated_at,
    fearAndGreed: d.fear_and_greed_index ?? null,
  };
}

// ---- /search/trending (coins only; NFTs, categories and RWAs are not used)
const trendingItemDto = z.object({
  item: z.object({
    id: z.string(),
    name: z.string(),
    symbol: z.string(),
    market_cap_rank: z.number().nullable().optional(),
    thumb: z.string().nullable().optional(),
    score: z.number(),
    data: z
      .object({
        price: z.number().nullable().optional(),
        price_change_percentage_24h: z.record(z.string(), z.number()).nullable().optional(),
      })
      .optional(),
  }),
});

export const trendingDto = z.object({ coins: z.array(trendingItemDto) });

export function toTrendingCoins(dto: z.infer<typeof trendingDto>): TrendingCoin[] {
  return dto.coins.map(({ item }) => ({
    id: item.id,
    name: item.name,
    symbol: item.symbol,
    marketCapRank: item.market_cap_rank ?? null,
    thumbUrl: item.thumb ?? null,
    priceUsd: item.data?.price ?? null,
    priceChange24hPct: item.data?.price_change_percentage_24h?.usd ?? null,
    score: item.score,
  }));
}

// ---- /global/market_cap_chart?days=1&vs_currency=usd (paid plans): total crypto market cap, hourly for one day
export const globalMarketCapChartDto = z.object({
  market_cap_chart: z.object({ market_cap: z.array(z.tuple([z.number(), z.number()])) }),
});

export function toMarketCapPoints(dto: z.infer<typeof globalMarketCapChartDto>): PricePoint[] {
  return dto.market_cap_chart.market_cap.map(([timestamp, usd]) => ({ timestamp, priceUsd: usd }));
}
