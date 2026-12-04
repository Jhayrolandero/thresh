import type { z } from "zod";

import type { WalletBalances } from "../../domain/holding";
import type { MarketSummary } from "../../domain/market-summary";
import type { NewsItem } from "../../domain/news-item";
import type { PoolDepth } from "../../domain/pool-depth";
import type { CoinPrice, PricePoint } from "../../domain/price";
import type { Transfer } from "../../domain/transfer";
import type { TrendingCoin } from "../../domain/trending-coin";
import {
  globalDto,
  marketChartDto,
  simplePriceDto,
  toCoinPrices,
  toMarketSummary,
  toPricePoints,
  toTrendingCoins,
  trendingDto,
} from "./dto/market";
import { newsDto, toNewsItems } from "./dto/news";
import { tokenPoolsDto, toPoolDepths } from "./dto/pools";
import { toTransfers, toWalletBalances, walletBalancesDto, walletTransfersDto } from "./dto/wallet";
import {
  CoinGeckoError,
  CoinGeckoHttpError,
  CoinGeckoRateLimitError,
  CoinGeckoShapeError,
} from "./errors";

export const COINGECKO_PRO_BASE_URL = "https://pro-api.coingecko.com/api/v3";
/** CoinGecko rejects a transfers window longer than 30 days (HTTP 400). */
export const MAX_TRANSFER_WINDOW_SECONDS = 30 * 24 * 60 * 60;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type CoinGeckoClientOptions = {
  apiKey: string;
  fetch: FetchLike;
  baseUrl?: string;
};

export type TransferQuery = {
  /** Unix seconds; to - from must be at most 30 days. */
  from: number;
  to: number;
  /** meta.next_cursor from the previous page. Send it with the same from/to. */
  cursor?: string;
};

export type TransferPage = {
  transfers: Transfer[];
  nextCursor: string | null;
};

export type CoinGeckoClient = {
  /** Solana balances of a wallet (native SOL included). */
  getWalletBalances(address: string): Promise<WalletBalances>;
  /** One page (up to 100) of SPL token transfers. Native SOL transfers are not returned by CoinGecko. */
  getWalletTransfers(address: string, query: TransferQuery): Promise<TransferPage>;
  /** USD price and 24h change. Unknown ids are left out, as CoinGecko leaves them out. */
  getSimplePrices(coinIds: string[]): Promise<CoinPrice[]>;
  /** USD price history over the last `days` days. */
  getMarketChart(coinId: string, days: number | "max"): Promise<PricePoint[]>;
  getNews(options?: { coinId?: string }): Promise<NewsItem[]>;
  getGlobal(): Promise<MarketSummary>;
  getTrending(): Promise<TrendingCoin[]>;
  /** DEX pools trading a Solana token, with liquidity per pool. */
  getTokenPools(tokenAddress: string): Promise<PoolDepth[]>;
};

type Query = Record<string, string | number | undefined>;

export function createCoinGeckoClient(options: CoinGeckoClientOptions): CoinGeckoClient {
  const baseUrl = options.baseUrl ?? COINGECKO_PRO_BASE_URL;
  const get = <S extends z.ZodType>(path: string, query: Query, schema: S) =>
    request(options, baseUrl, path, query, schema);
  const seg = encodeURIComponent;

  return {
    async getWalletBalances(address) {
      const dto = await get(`/onchain/wallets/${seg(address)}/balances`, { networks: "solana" }, walletBalancesDto);
      return toWalletBalances(dto);
    },

    async getWalletTransfers(address, { from, to, cursor }) {
      assertTransferWindow(from, to);
      const dto = await get(
        `/onchain/networks/solana/wallets/${seg(address)}/transfers`,
        { from, to, cursor },
        walletTransfersDto,
      );
      return { transfers: toTransfers(dto), nextCursor: dto.meta?.next_cursor ?? null };
    },

    async getSimplePrices(coinIds) {
      if (coinIds.length === 0) return [];
      const dto = await get(
        "/simple/price",
        { ids: coinIds.join(","), vs_currencies: "usd", include_24hr_change: "true" },
        simplePriceDto,
      );
      return toCoinPrices(dto);
    },

    async getMarketChart(coinId, days) {
      if (days !== "max" && !(days > 0)) throw new RangeError("days must be positive or \"max\"");
      const dto = await get(`/coins/${seg(coinId)}/market_chart`, { vs_currency: "usd", days }, marketChartDto);
      return toPricePoints(dto);
    },

    async getNews({ coinId } = {}) {
      return toNewsItems(await get("/news", { coin_id: coinId }, newsDto));
    },

    async getGlobal() {
      return toMarketSummary(await get("/global", {}, globalDto));
    },

    async getTrending() {
      return toTrendingCoins(await get("/search/trending", {}, trendingDto));
    },

    async getTokenPools(tokenAddress) {
      const dto = await get(`/onchain/networks/solana/tokens/${seg(tokenAddress)}/pools`, {}, tokenPoolsDto);
      return toPoolDepths(dto);
    },
  };
}

function assertTransferWindow(from: number, to: number): void {
  if (!Number.isInteger(from) || !Number.isInteger(to)) {
    throw new RangeError("from and to must be unix seconds (integers)");
  }
  if (to <= from) throw new RangeError("to must be after from");
  if (to - from > MAX_TRANSFER_WINDOW_SECONDS) {
    throw new RangeError("transfer window cannot exceed 30 days");
  }
}

async function request<S extends z.ZodType>(
  options: CoinGeckoClientOptions,
  baseUrl: string,
  path: string,
  query: Query,
  schema: S,
): Promise<z.output<S>> {
  const response = await send(options, buildUrl(baseUrl, path, query), path);

  if (response.status === 429) {
    throw new CoinGeckoRateLimitError(path, parseRetryAfter(response.headers.get("retry-after")));
  }
  if (!response.ok) throw new CoinGeckoHttpError(response.status, path);

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new CoinGeckoShapeError(path, ["body is not JSON"]);
  }

  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    // Issue paths and messages only: never echo response values into errors.
    const issues = parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.code}`);
    throw new CoinGeckoShapeError(path, issues);
  }
  return parsed.data;
}

async function send(options: CoinGeckoClientOptions, url: string, path: string): Promise<Response> {
  try {
    return await options.fetch(url, {
      headers: { accept: "application/json", "x-cg-pro-api-key": options.apiKey },
    });
  } catch {
    // The underlying error is dropped on purpose: we cannot vouch for what it carries.
    throw new CoinGeckoError(`CoinGecko ${path} request failed (network)`, path);
  }
}

function buildUrl(baseUrl: string, path: string, query: Query): string {
  const params = new URLSearchParams();
  for (const [name, value] of Object.entries(query)) {
    if (value !== undefined) params.set(name, String(value));
  }
  const search = params.toString();
  return `${baseUrl}${path}${search ? `?${search}` : ""}`;
}

/** Seconds form only ("30"); an HTTP-date or junk gives null. */
function parseRetryAfter(header: string | null): number | null {
  if (header === null || !/^\d+$/.test(header.trim())) return null;
  return Number(header.trim());
}
