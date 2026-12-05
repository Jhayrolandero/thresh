import type { z } from "zod";

import type { WalletBalances } from "../../domain/holding";
import type { KeyInfo } from "../../domain/key-info";
import type { MarketSummary } from "../../domain/market-summary";
import type { NewsItem } from "../../domain/news-item";
import type { PoolDepth } from "../../domain/pool-depth";
import type { CoinPrice, PricePoint } from "../../domain/price";
import type { CoinMatch, SolanaToken } from "../../domain/solana-token";
import type { Transfer } from "../../domain/transfer";
import type { TrendingCoin } from "../../domain/trending-coin";
import { keyDto, toKeyInfo } from "./dto/key";
import {
  globalDto,
  globalMarketCapChartDto,
  marketChartDto,
  simplePriceDto,
  toCoinPrices,
  toMarketSummary,
  toMarketCapPoints,
  toPricePoints,
  toTrendingCoins,
  trendingDto,
} from "./dto/market";
import { newsDto, toNewsItems } from "./dto/news";
import { coinDetailDto, searchDto, toCoinMatches, toSolanaToken } from "./dto/search";
import { tokenPoolsDto, toPoolDepths } from "./dto/pools";
import { toTokenImages, tokensMultiDto } from "./dto/tokens";
import {
  toTransfers,
  toWalletBalancesPage,
  walletBalancesDto,
  walletTransfersDto,
  type WalletBalancesPage,
} from "./dto/wallet";
import {
  CoinGeckoError,
  CoinGeckoHttpError,
  CoinGeckoRateLimitError,
  CoinGeckoShapeError,
} from "./errors";

export const COINGECKO_PRO_BASE_URL = "https://pro-api.coingecko.com/api/v3";
/** CoinGecko's maximum per_page for wallet balances. */
export const BALANCES_PER_PAGE = 100;
export const DEFAULT_MAX_BALANCE_PAGES = 10;
/** CoinGecko's maximum addresses for the multi-token endpoint. */
export const MAX_TOKENS_PER_CALL = 30;
/** CoinGecko rejects a transfers window longer than 30 days (HTTP 400). */
export const MAX_TRANSFER_WINDOW_SECONDS = 30 * 24 * 60 * 60;

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type CoinGeckoClientOptions = {
  apiKey: string;
  fetch: FetchLike;
  baseUrl?: string;
  /** Clock for an HTTP-date retry-after; defaults to Date.now. */
  now?: () => number;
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
/**
   * Solana balances of a wallet (native SOL included), paged through
   * (page/per_page) up to maxPages; truncated says whether the cap stopped us.
   */
  getWalletBalances(address: string, options?: { maxPages?: number }): Promise<WalletBalances>;
  /** One page (up to 100) of SPL token transfers. Native SOL transfers are not returned by CoinGecko. */
  getWalletTransfers(address: string, query: TransferQuery): Promise<TransferPage>;
  /** USD price and 24h change. Unknown ids are left out, as CoinGecko leaves them out. */
  getSimplePrices(coinIds: string[]): Promise<CoinPrice[]>;
  /** USD price history over the last `days` days. */
  getMarketChart(coinId: string, days: number | "max"): Promise<PricePoint[]>;
  getNews(options?: { coinId?: string }): Promise<NewsItem[]>;
  getGlobal(): Promise<MarketSummary>;
  /** Total crypto market cap over the last day, hourly (a paid-plan endpoint). */
  getGlobalMarketCap24h(): Promise<PricePoint[]>;
  getTrending(): Promise<TrendingCoin[]>;
  /** DEX pools trading a Solana token, with liquidity per pool. */
  getTokenPools(tokenAddress: string): Promise<PoolDepth[]>;
  /**
   * Image URL of each Solana token CoinGecko knows, by token address, in one call
   * (up to 30 addresses, MAX_TOKENS_PER_CALL). Unknown tokens are not in the map.
   */
  getTokenImages(tokenAddresses: string[]): Promise<Map<string, string>>;
  /** Coins whose name or ticker matches a query (GET /search), best known first. */
  searchCoins(query: string): Promise<CoinMatch[]>;
  /** A coin's Solana token (mint and decimals); null when the coin has none. */
  getSolanaToken(coinId: string): Promise<SolanaToken | null>;
  /** The coin of a Solana mint; null when CoinGecko doesn't know it (HTTP 404). */
  getSolanaTokenByMint(mint: string): Promise<SolanaToken | null>;
  /** The key's plan, rate limit and calls used this month (GET /key; Pro API only). */
  getKeyInfo(): Promise<KeyInfo>;
};

type Query = Record<string, string | number | undefined>;

export function createCoinGeckoClient(options: CoinGeckoClientOptions): CoinGeckoClient {
  const baseUrl = options.baseUrl ?? COINGECKO_PRO_BASE_URL;
  const get = <S extends z.ZodType>(path: string, query: Query, schema: S) =>
    request(options, baseUrl, path, query, schema);
  const seg = encodeURIComponent;

  return {
    async getWalletBalances(address, { maxPages = DEFAULT_MAX_BALANCE_PAGES } = {}) {
      const path = `/onchain/wallets/${seg(address)}/balances`;
      const fetchPage = async (page: number) =>
        toWalletBalancesPage(await get(path, { networks: "solana", per_page: BALANCES_PER_PAGE, page }, walletBalancesDto));
      return collectBalancePages(fetchPage, maxPages);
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

    async getGlobalMarketCap24h() {
      return toMarketCapPoints(await get("/global/market_cap_chart", { days: 1, vs_currency: "usd" }, globalMarketCapChartDto));
    },

    async getTrending() {
      return toTrendingCoins(await get("/search/trending", {}, trendingDto));
    },

    async getTokenPools(tokenAddress) {
      const dto = await get(`/onchain/networks/solana/tokens/${seg(tokenAddress)}/pools`, {}, tokenPoolsDto);
      return toPoolDepths(dto);
    },

    async getTokenImages(tokenAddresses) {
      const unique = [...new Set(tokenAddresses)];
      if (unique.length === 0) return new Map();
      if (unique.length > MAX_TOKENS_PER_CALL) throw new RangeError(`at most ${MAX_TOKENS_PER_CALL} token addresses per call`);
      const dto = await get(`/onchain/networks/solana/tokens/multi/${unique.map(seg).join(",")}`, {}, tokensMultiDto);
      return toTokenImages(dto);
    },

    async searchCoins(query) {
      return toCoinMatches(await get("/search", { query }, searchDto));
    },

    async getSolanaToken(coinId) {
      const dto = await get(
        `/coins/${seg(coinId)}`,
        { localization: "false", tickers: "false", market_data: "false", community_data: "false", developer_data: "false", sparkline: "false" },
        coinDetailDto,
      );
      return toSolanaToken(dto);
    },

    async getKeyInfo() {
      return toKeyInfo(await get("/key", {}, keyDto));
    },

    async getSolanaTokenByMint(mint) {
      try {
        return toSolanaToken(await get(`/coins/solana/contract/${seg(mint)}`, {}, coinDetailDto));
      } catch (error) {
        if (error instanceof CoinGeckoHttpError && error.status === 404) return null;
        throw error;
      }
    },
  };
}

/**
 * Totals come from page 1. Stops at the cap, when we have holdingCount
 * holdings, or on a short page (no more to come).
 */
async function collectBalancePages(
  fetchPage: (page: number) => Promise<WalletBalancesPage>,
  maxPages: number,
): Promise<WalletBalances> {
  if (!Number.isInteger(maxPages) || maxPages < 1) throw new RangeError("maxPages must be a positive integer");

  const first = await fetchPage(1);
  const holdings = [...first.holdings];
  let pagesFetched = 1;
  let lastPageSize = first.holdings.length;

  while (holdings.length < first.holdingCount && lastPageSize === BALANCES_PER_PAGE && pagesFetched < maxPages) {
    const next = await fetchPage(pagesFetched + 1);
    holdings.push(...next.holdings);
    pagesFetched += 1;
    lastPageSize = next.holdings.length;
  }

  return { ...first, holdings, pagesFetched, truncated: holdings.length < first.holdingCount };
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
    const now = options.now ?? Date.now;
    throw new CoinGeckoRateLimitError(path, parseRetryAfter(response.headers.get("retry-after"), now()));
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

/** Delay-seconds ("30") or an HTTP-date (seconds from now, at least 0); anything else gives null. */
export function parseRetryAfter(header: string | null, nowMs: number): number | null {
  const value = header?.trim();
  if (!value) return null;
  if (/^\d+$/.test(value)) return Number(value);
  const at = Date.parse(value);
  if (Number.isNaN(at)) return null;
  return Math.max(0, Math.ceil((at - nowMs) / 1000));
}
