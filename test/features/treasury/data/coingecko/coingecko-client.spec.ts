import { describe, expect, it } from "vitest";

import {
  COINGECKO_PRO_BASE_URL,
  createCoinGeckoClient,
  parseRetryAfter,
} from "@/features/treasury/data/coingecko/coingecko-client";
import {
  CoinGeckoError,
  CoinGeckoHttpError,
  CoinGeckoRateLimitError,
  CoinGeckoShapeError,
} from "@/features/treasury/data/coingecko/errors";

import { TEST_KEY, fakeFetch, fixture, json } from "./fake-fetch";

const PYTH = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const JITO = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
const BONK = "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263";

function clientServing(body: unknown) {
  const fake = fakeFetch(() => json(body));
  return { client: createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fake.fetch }), calls: fake.calls };
}

function clientAnswering(response: () => Response) {
  return createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fakeFetch(response).fetch });
}

describe("request", () => {
  it("calls the Pro base URL with the key header", async () => {
    const { client, calls } = clientServing(fixture("global"));
    await client.getGlobal();
    expect(calls).toHaveLength(1);
    expect(calls[0].url.href).toBe(`${COINGECKO_PRO_BASE_URL}/global`);
    expect(calls[0].headers["x-cg-pro-api-key"]).toBe(TEST_KEY);
  });
});

describe("getWalletBalances", () => {
  it("maps the recorded Jito balances", async () => {
    const { client, calls } = clientServing(fixture("wallet-balances-jito"));
    const result = await client.getWalletBalances(JITO);

    expect(calls[0].url.pathname).toBe(`/api/v3/onchain/wallets/${JITO}/balances`);
    expect(calls[0].url.searchParams.get("networks")).toBe("solana");
    expect(calls[0].url.searchParams.get("per_page")).toBe("100");
    expect(calls[0].url.searchParams.get("page")).toBe("1");
    expect(calls).toHaveLength(1);
    expect(result).toMatchObject({ pagesFetched: 1, truncated: false });
    expect(result.walletAddress).toBe(JITO);
    expect(result.totalValueUsd).toBeCloseTo(3338264.57438151, 4);
    expect(result.holdingCount).toBe(22);
    expect(result.holdings).toHaveLength(22);
    expect(result.holdings[0]).toMatchObject({
      symbol: "JTO",
      tokenType: "spl",
      decimals: 9,
      balanceRaw: "13544877000000000",
      balance: 13544877,
      coingeckoCoinId: "jito-governance-token",
    });
    const sol = result.holdings.find((h) => h.tokenType === "native");
    expect(sol?.symbol).toBe("SOL");
  });

  it("keeps a missing price as null, never 0", async () => {
    const { client } = clientServing(fixture("wallet-balances-jito"));
    const result = await client.getWalletBalances(JITO);
    const unpriced = result.holdings.filter((h) => h.priceUsd === null);
    expect(unpriced.length).toBeGreaterThan(0);
    for (const h of unpriced) expect(h.valueUsd).toBeNull();
  });
});

describe("getWalletBalances paging (synthetic: no recorded wallet has over 100 holdings)", () => {
  type BalancesBody = { data: { attributes: { total_holdings: number; balances: unknown[] } } };

  /** A wallet of `count` holdings (clones of the recorded JTO row); page sizes follow per_page, or `pageSizes` when given. */
  function pagedBalances(count: number, pageSizes?: number[]) {
    const template = fixture("wallet-balances-jito") as BalancesBody;
    const row = template.data.attributes.balances[0];
    return fakeFetch((url) => {
      const page = Number(url.searchParams.get("page"));
      const perPage = Number(url.searchParams.get("per_page"));
      const start = (page - 1) * perPage;
      const size = pageSizes ? (pageSizes[page - 1] ?? 0) : Math.max(0, Math.min(perPage, count - start));
      const body = structuredClone(template);
      body.data.attributes.total_holdings = count;
      body.data.attributes.balances = Array.from({ length: size }, () => row);
      return json(body);
    });
  }

  it("pages through every page until it has total_holdings", async () => {
    const fake = pagedBalances(230);
    const client = createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fake.fetch });
    const result = await client.getWalletBalances(JITO);

    expect(fake.calls.map((c) => c.url.searchParams.get("page"))).toEqual(["1", "2", "3"]);
    expect(result.holdings).toHaveLength(230);
    expect(result).toMatchObject({ holdingCount: 230, pagesFetched: 3, truncated: false });
  });

  it("stops at the page cap and says it was truncated", async () => {
    const fake = pagedBalances(230);
    const client = createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fake.fetch });
    const result = await client.getWalletBalances(JITO, { maxPages: 2 });

    expect(fake.calls).toHaveLength(2);
    expect(result.holdings).toHaveLength(200);
    expect(result).toMatchObject({ holdingCount: 230, pagesFetched: 2, truncated: true });
  });

  it("stops on a short page even if the count says there is more", async () => {
    const fake = pagedBalances(250, [100, 30, 100]);
    const client = createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fake.fetch });
    const result = await client.getWalletBalances(JITO);

    expect(fake.calls).toHaveLength(2);
    expect(result).toMatchObject({ pagesFetched: 2, truncated: true });
    expect(result.holdings).toHaveLength(130);
  });

  it("rejects a non-positive page cap before calling", async () => {
    const fake = pagedBalances(10);
    const client = createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fake.fetch });
    await expect(client.getWalletBalances(JITO, { maxPages: 0 })).rejects.toBeInstanceOf(RangeError);
    expect(fake.calls).toHaveLength(0);
  });
});

describe("getWalletBalances null balance", () => {
  it("derives balance from balance_raw / 10^decimals when balance is null (synthetic: CoinGecko docs say it can be)", async () => {
    const body = fixture("wallet-balances-jito") as { data: { attributes: { balances: Record<string, unknown>[] } } };
    body.data.attributes.balances[0].balance = null;
    const { client } = clientServing(body);
    const result = await client.getWalletBalances(JITO);
    expect(result.holdings[0].balanceRaw).toBe("13544877000000000");
    expect(result.holdings[0].balance).toBe(13544877);
  });
});

describe("getWalletTransfers", () => {
  const from = 1793858344;
  const to = from + 29 * 86400;

  it("sends from/to/cursor and returns the next cursor", async () => {
    const { client, calls } = clientServing(fixture("wallet-transfers-30d-pyth_unix"));
    const page = await client.getWalletTransfers(PYTH, { from, to, cursor: "abc" });

    const url = calls[0].url;
    expect(url.pathname).toBe(`/api/v3/onchain/networks/solana/wallets/${PYTH}/transfers`);
    expect(url.searchParams.get("from")).toBe(String(from));
    expect(url.searchParams.get("to")).toBe(String(to));
    expect(url.searchParams.get("cursor")).toBe("abc");
    expect(page.transfers).toHaveLength(100);
    expect(page.nextCursor).toMatch(/^eyJ/);
    expect(page.transfers[0]).toMatchObject({
      direction: "in",
      symbol: "PYTH",
      decimals: 6,
      amountRaw: "16178867780",
      amount: 16178.86778,
    });
  });

  it("omits cursor on the first page and returns null at the end", async () => {
    const { client, calls } = clientServing(fixture("wallet-transfers-pyth"));
    const page = await client.getWalletTransfers(PYTH, { from, to });
    expect(calls[0].url.searchParams.has("cursor")).toBe(false);
    expect(page.nextCursor).toBeNull();
    expect(page.transfers).toHaveLength(21);
  });

  it("falls back to amount_raw / 10^decimals when amount is null (synthetic: no recording has a null amount)", async () => {
    const body = fixture("wallet-transfers-jito") as { data: { attributes: Record<string, unknown> }[] };
    body.data[0].attributes.amount = null;
    body.data[0].attributes.amount_raw = "123456789012345678901";
    body.data[0].attributes.decimals = 9;
    const { client } = clientServing(body);
    const page = await client.getWalletTransfers(JITO, { from, to });
    expect(page.transfers[0].amount).toBeCloseTo(123456789012.345678901, 3);
    expect(page.transfers[0].amountRaw).toBe("123456789012345678901");
  });

  it.each([
    ["longer than 30 days", from, from + 30 * 86400 + 1],
    ["to before from", to, from],
    ["non-integer seconds", from + 0.5, to],
  ])("rejects a window %s before calling CoinGecko", async (_label, f, t) => {
    const { client, calls } = clientServing(fixture("wallet-transfers-pyth"));
    await expect(client.getWalletTransfers(PYTH, { from: f, to: t })).rejects.toBeInstanceOf(RangeError);
    expect(calls).toHaveLength(0);
  });

  it("accepts exactly 30 days", async () => {
    const { client } = clientServing(fixture("wallet-transfers-pyth"));
    await expect(client.getWalletTransfers(PYTH, { from, to: from + 30 * 86400 })).resolves.toBeDefined();
  });
});

describe("getSimplePrices", () => {
  it("asks for USD with 24h change and maps each coin", async () => {
    const { client, calls } = clientServing(fixture("simple-price"));
    const prices = await client.getSimplePrices(["solana", "usd-coin", "bonk"]);
    const q = calls[0].url.searchParams;
    expect(calls[0].url.pathname).toBe("/api/v3/simple/price");
    expect(q.get("ids")).toBe("solana,usd-coin,bonk");
    expect(q.get("vs_currencies")).toBe("usd");
    expect(q.get("include_24hr_change")).toBe("true");
    expect(prices).toContainEqual({ coinId: "solana", usd: 67.19, change24hPct: -1.422973098389384 });
    expect(prices).toHaveLength(3);
  });

  it("makes no call for an empty list", async () => {
    const { client, calls } = clientServing({});
    expect(await client.getSimplePrices([])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});

describe("getMarketChart", () => {
  it("maps prices to points", async () => {
    const { client, calls } = clientServing(fixture("sol-chart-30d"));
    const points = await client.getMarketChart("solana", 30);
    expect(calls[0].url.pathname).toBe("/api/v3/coins/solana/market_chart");
    expect(calls[0].url.searchParams.get("days")).toBe("30");
    expect(calls[0].url.searchParams.get("vs_currency")).toBe("usd");
    expect(points).toHaveLength(721);
    expect(points[0].timestamp).toBe(1793772000000);
    expect(typeof points[0].priceUsd).toBe("number");
  });
});

describe("getNews", () => {
  it("filters by coin when given", async () => {
    const { client, calls } = clientServing(fixture("news-jto"));
    const news = await client.getNews({ coinId: "jito-governance-token" });
    expect(calls[0].url.pathname).toBe("/api/v3/news");
    expect(calls[0].url.searchParams.get("coin_id")).toBe("jito-governance-token");
    expect(news).toHaveLength(10);
    for (const item of news) expect(item.relatedCoinIds).toContain("jito-governance-token");
  });

  it("sends no coin_id without one and keeps a missing image as null", async () => {
    const { client, calls } = clientServing(fixture("news"));
    const news = await client.getNews();
    expect(calls[0].url.search).toBe("");
    expect(news).toHaveLength(10);
    // The recording has image: null on items 1, 2 and 7.
    expect(news[1].imageUrl).toBeNull();
    expect(typeof news[0].imageUrl).toBe("string");
  });
});

describe("getGlobal", () => {
  it("maps the market summary", async () => {
    const { client } = clientServing(fixture("global"));
    const summary = await client.getGlobal();
    expect(summary.totalMarketCapUsd).toBeCloseTo(1884117572210.6963);
    expect(summary.marketCapPercentage.btc).toBeCloseTo(55.29, 2);
    expect(summary.marketCapChange24hPct).toBeCloseTo(-10.66, 2);
    expect(summary.fearAndGreed).toEqual({ value: 19, sentiment: "extreme_fear" });
  });
});

describe("getGlobalMarketCap24h", () => {
  it("reads the hourly total market cap of the last day", async () => {
    const { client, calls } = clientServing(fixture("global-market-cap-chart"));
    const points = await client.getGlobalMarketCap24h();
    expect(calls[0].url.pathname).toBe("/api/v3/global/market_cap_chart");
    expect(calls[0].url.searchParams.get("days")).toBe("1");
    expect(points).toHaveLength(24);
    expect(points[0]).toEqual({ timestamp: 1796310000000, priceUsd: 1967109114098.2102 });
  });
});

describe("getTrending", () => {
  it("maps trending coins with their USD 24h change", async () => {
    const { client, calls } = clientServing(fixture("trending"));
    const coins = await client.getTrending();
    expect(calls[0].url.pathname).toBe("/api/v3/search/trending");
    expect(coins).toHaveLength(15);
    expect(coins[0]).toMatchObject({ id: "bitcoin", symbol: "BTC", marketCapRank: 1, score: 0 });
    expect(typeof coins[0].priceChange24hPct).toBe("number");
  });
});

describe("getTokenImages", () => {
  const JTO = "jtojtomepa8beP8AuQc6eXt5FriJwfFMwQx2v2f9mCL";
  const WSOL = "So11111111111111111111111111111111111111112";

  it("asks once for all the addresses and maps the ones CoinGecko knows (recorded response)", async () => {
    const { client, calls } = clientServing(fixture("onchain-tokens-multi"));
    const images = await client.getTokenImages([JTO, WSOL, JTO, "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"]);
    expect(calls).toHaveLength(1);
    expect(calls[0].url.pathname).toBe(`/api/v3/onchain/networks/solana/tokens/multi/${JTO},${WSOL},4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU`);
    expect([...images.keys()]).toEqual([JTO, WSOL]); // the unknown devnet mint is not in the answer
    expect(images.get(JTO)).toMatch(/^https:\/\/coin-images\.coingecko\.com\//);
  });

  it("makes no call for no addresses, and drops a placeholder that is not an https image", async () => {
    const { client, calls } = clientServing({ data: [{ attributes: { address: JTO, image_url: "missing.png" } }, { attributes: { address: WSOL, image_url: null } }] });
    expect((await client.getTokenImages([])).size).toBe(0);
    expect(calls).toHaveLength(0);
    expect((await client.getTokenImages([JTO, WSOL])).size).toBe(0);
  });
});

describe("getTokenPools", () => {
  it("returns liquidity per pool", async () => {
    const { client, calls } = clientServing(fixture("bonk-pools"));
    const pools = await client.getTokenPools(BONK);
    expect(calls[0].url.pathname).toBe(`/api/v3/onchain/networks/solana/tokens/${BONK}/pools`);
    expect(pools).toHaveLength(20);
    expect(pools[0]).toMatchObject({
      poolAddress: "31p1hptjhFo6ZD8oBqkfutNXQKGGPyi7YcEAfsyKW777",
      name: "Bonk / USDC",
      dexId: "meteora",
      liquidityUsd: 188132.1958,
      baseTokenId: `solana_${BONK}`,
    });
  });
});

describe("parseRetryAfter", () => {
  const now = Date.parse("2026-12-04T06:00:00Z");

  it.each([
    ["17", 17],
    [" 0 ", 0],
    ["Fri, 04 Dec 2026 06:01:00 GMT", 60],
    ["Fri, 04 Dec 2026 06:00:00 GMT", 0],
    ["Fri, 04 Dec 2026 05:59:00 GMT", 0],
    ["soon", null],
    ["", null],
    [null, null],
  ])("%j gives %j", (header, expected) => {
    expect(parseRetryAfter(header, now)).toBe(expected);
  });
});

describe("errors", () => {
  const expectNoKey = (error: unknown) => {
    expect(String((error as Error).message)).not.toContain(TEST_KEY);
    expect(JSON.stringify(error)).not.toContain(TEST_KEY);
  };

  it("throws CoinGeckoRateLimitError with retry-after on 429", async () => {
    const client = clientAnswering(() => json({}, { status: 429, headers: { "retry-after": "17" } }));
    const error = await client.getGlobal().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoinGeckoRateLimitError);
    expect(error).toMatchObject({ status: 429, retryAfterSeconds: 17, path: "/global" });
    expectNoKey(error);
  });

  it("reads an HTTP-date retry-after as seconds from now", async () => {
    const now = Date.parse("2026-12-04T06:00:00Z");
    const client = createCoinGeckoClient({
      apiKey: TEST_KEY,
      now: () => now,
      fetch: fakeFetch(() => json({}, { status: 429, headers: { "retry-after": "Fri, 04 Dec 2026 06:00:45 GMT" } })).fetch,
    });
    const error = await client.getGlobal().catch((e: unknown) => e);
    expect((error as CoinGeckoRateLimitError).retryAfterSeconds).toBe(45);
  });

  it("gives retryAfterSeconds null when the 429 has no retry-after", async () => {
    const client = clientAnswering(() => json({}, { status: 429 }));
    const error = await client.getGlobal().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoinGeckoRateLimitError);
    expect((error as CoinGeckoRateLimitError).retryAfterSeconds).toBeNull();
  });

  it("throws CoinGeckoHttpError(status) on other non-200s", async () => {
    const client = clientAnswering(() => json({ error: "coin not found" }, { status: 404 }));
    const error = await client.getMarketChart("notacoin", 1).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoinGeckoHttpError);
    expect(error).not.toBeInstanceOf(CoinGeckoRateLimitError);
    expect((error as CoinGeckoHttpError).status).toBe(404);
    expectNoKey(error);
  });

  it("throws CoinGeckoShapeError on an unexpected shape", async () => {
    const client = clientAnswering(() => json({ data: { attributes: { balances: "nope" } } }));
    const error = await client.getWalletBalances(PYTH).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoinGeckoShapeError);
    expect((error as CoinGeckoShapeError).issues.length).toBeGreaterThan(0);
    expectNoKey(error);
  });

  it("throws CoinGeckoShapeError when a number string is not a number", async () => {
    const body = fixture("wallet-balances-jito") as { data: { attributes: Record<string, unknown> } };
    body.data.attributes.total_value_usd = "";
    const error = await clientAnswering(() => json(body)).getWalletBalances(JITO).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoinGeckoShapeError);
  });

  it("throws CoinGeckoShapeError on a non-JSON 200", async () => {
    const client = clientAnswering(() => new Response("<html>oops</html>", { status: 200 }));
    await expect(client.getTrending()).rejects.toBeInstanceOf(CoinGeckoShapeError);
  });

  it("wraps a network failure without passing its message through", async () => {
    const client = createCoinGeckoClient({
      apiKey: TEST_KEY,
      fetch: async () => {
        throw new Error(`boom ${TEST_KEY}`);
      },
    });
    const error = await client.getGlobal().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CoinGeckoError);
    expectNoKey(error);
  });
});

describe("swap-token lookups (recorded 2026-12-04)", () => {
  it("searchCoins maps coins, tickers upper case", async () => {
    const { client, calls } = clientServing(fixture("search-jup"));
    const matches = await client.searchCoins("JUP");
    expect(calls[0].url.pathname).toBe("/api/v3/search");
    expect(calls[0].url.searchParams.get("query")).toBe("JUP");
    expect(matches[0]).toMatchObject({ coinId: "jupiter-exchange-solana", symbol: "JUP", name: "Jupiter" });
  });

  it("getSolanaToken reads the coin's Solana mint and decimals, with the heavy sections off", async () => {
    const { client, calls } = clientServing(fixture("coin-jupiter-exchange-solana"));
    expect(await client.getSolanaToken("jupiter-exchange-solana")).toEqual({
      coinId: "jupiter-exchange-solana",
      symbol: "JUP",
      name: "Jupiter",
      mint: "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN",
      decimals: 6,
    });
    expect(calls[0].url.searchParams.get("market_data")).toBe("false");
    expect(calls[0].url.searchParams.get("tickers")).toBe("false");
  });

  it("getSolanaToken is null for a coin with no Solana token", async () => {
    const { client } = clientServing(fixture("coin-jupiter"));
    expect(await client.getSolanaToken("jupiter")).toBeNull();
  });

  it("getSolanaTokenByMint is null on CoinGecko's 404", async () => {
    const client = clientAnswering(() => json({ error: "coin not found" }, { status: 404 }));
    expect(await client.getSolanaTokenByMint("W6G1dJmVNb7VhS3i9LdsQXzAtoviowTsGDZhzMnS4h3")).toBeNull();
  });
});

describe("getKeyInfo", () => {
  it("maps the recorded GET /key answer", async () => {
    const { client, calls } = clientServing(fixture("key-check"));
    expect(await client.getKeyInfo()).toEqual({ plan: "Other", ratePerMinute: 500, monthlyCredit: 500000, callsThisMonth: 4, remainingThisMonth: 499996 });
    expect(calls[0].url.pathname).toBe("/api/v3/key");
    expect(calls[0].headers["x-cg-pro-api-key"]).toBe(TEST_KEY);
  });

  it("an answer without the usage fields is a shape error, not made-up numbers", async () => {
    const { client } = clientServing({ plan: "Other" });
    await expect(client.getKeyInfo()).rejects.toBeInstanceOf(CoinGeckoShapeError);
  });
});
