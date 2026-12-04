import { describe, expect, it } from "vitest";

import { getDashboard, type DashboardDeps } from "@/features/treasury/application/get-dashboard";
import { createCoinGeckoClient } from "@/features/treasury/data/coingecko/coingecko-client";
import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";
import type { TileResult } from "@/features/treasury/domain/tile-result";

import { TEST_KEY, fakeFetch, fixture, json } from "../data/coingecko/fake-fetch";
import { TEST_RPC_URL, fakeRpc } from "../data/solana/fake-rpc";

const JITO = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
const DEVNET_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";

/** The last point of the recorded 30-day chart: "now" for the tests, so the 7D and 30D ranges have data. */
const NOW = (fixture("market-chart-sol-30d") as { prices: [number, number][] }).prices.at(-1)![0];

type Answers = Partial<Record<"balances" | "transfers" | "news" | "global" | "trending" | "pools" | "chart" | "price" | "images", () => Response>>;

/** A CoinGecko client answering from recorded fixtures by endpoint; `answers` replaces some of them. */
function coingecko(answers: Answers = {}, transfers = "wallet-transfers-30d-jito_unix") {
  const fake = fakeFetch((url) => {
    const path = url.pathname.replace("/api/v3", "");
    const pick = (key: keyof Answers, fallback: () => Response) => (answers[key] ?? fallback)();
    if (/^\/onchain\/wallets\/[^/]+\/balances$/.test(path)) return pick("balances", () => json(fixture("wallet-balances-jito")));
    if (/\/wallets\/[^/]+\/transfers$/.test(path)) return pick("transfers", () => json(fixture(transfers)));
    if (path.startsWith("/onchain/networks/solana/tokens/multi/")) return pick("images", () => json(fixture("onchain-tokens-multi")));
    if (/\/tokens\/[^/]+\/pools$/.test(path)) return pick("pools", () => json(fixture("onchain-token-pools-bonk")));
    if (/^\/coins\/[^/]+\/market_chart$/.test(path)) return pick("chart", () => json(fixture("market-chart-sol-30d")));
    if (path === "/news") return pick("news", () => json(fixture("news-jto")));
    if (path === "/global") return pick("global", () => json(fixture("global")));
    if (path === "/search/trending") return pick("trending", () => json(fixture("trending")));
    if (path === "/simple/price") return pick("price", () => json(fixture("simple-price")));
    return new Response("no fixture", { status: 500 });
  });
  return { client: createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fake.fetch }), calls: fake.calls };
}

function deps(cg: ReturnType<typeof coingecko>, rpcFiles: string[] = []): DashboardDeps {
  const rpc = createSolanaRpc({ url: TEST_RPC_URL, fetch: fakeRpc(rpcFiles).fetch });
  return { coingecko: cg.client, solana: rpc, now: () => NOW };
}

async function resolved(run: ReturnType<typeof getDashboard>) {
  const entries = await Promise.all(Object.entries(run.tiles).map(async ([name, tile]) => [name, await tile] as const));
  return Object.fromEntries(entries) as Record<keyof typeof run.tiles, TileResult<unknown>>;
}

const dataOf = <T,>(result: TileResult<unknown>) => {
  if (result.status !== "ok") throw new Error(`expected ok, got ${result.status}`);
  return result.data as T;
};

describe("getDashboard, mainnet (recorded Jito data)", () => {
  it("fills every tile from the recorded responses", async () => {
    const cg = coingecko();
    const run = getDashboard(deps(cg), { address: JITO, network: "mainnet" });
    const tiles = await resolved(run);

    expect(run.fetchedAt).toBe(NOW);
    expect(Object.values(tiles).map((t) => t.status)).toEqual(Array(9).fill("ok"));

    expect(dataOf<{ totalUsd: number; holdingCount: number }>(tiles.totalValue)).toMatchObject({ holdingCount: 22 });
    expect(dataOf<{ totalUsd: number }>(tiles.totalValue).totalUsd).toBeCloseTo(3338264.57438151, 4);
    expect(dataOf<{ top: { label: string }[]; moreCount: number }>(tiles.holdings).top[0].label).toBe("JTO");
    expect(dataOf<{ sharePct: number }>(tiles.stableShare).sharePct).toBe(0);
    // Listed coins come with their CoinGecko image when it knows one (JTO is in the recorded images answer); the rest keep null.
    const listed = dataOf<{ top: { imageUrl: string | null }[] }>(tiles.holdings).top;
    expect(listed).toHaveLength(8);
    expect(listed[0].imageUrl).toMatch(/^https:\/\//);
    expect(listed[1].imageUrl).toBeNull();

    const history = dataOf<{ series: Record<string, { coverage: { coins: number } } | null> }>(tiles.valueHistory);
    expect(history.series["30D"]?.coverage.coins).toBeGreaterThan(3);
    expect(history.series["7D"]).not.toBeNull();
    expect(history.series["90D"]).toBeNull(); // the recorded history is 30 days long

    const flow = dataOf<{ outCount: number; outUsd: number; transferCount: number; truncated: boolean }>(tiles.moneyFlow);
    expect(flow).toMatchObject({ outCount: 1, transferCount: 1, truncated: false });
    expect(flow.outUsd).toBeGreaterThan(0);

    const market = dataOf<{ marketCapChange24hPct: number | null; trending: { rank: number; held: boolean; symbol: string } | null }>(tiles.market);
    expect(market.marketCapChange24hPct).toBe((fixture("global") as { data: { market_cap_change_percentage_24h_usd: number } }).data.market_cap_change_percentage_24h_usd);
    // The recorded trending list has a held coin (SOL) at #9, and a held coin beats the top of the list.
    expect(market.trending).toMatchObject({ held: true, symbol: "SOL", rank: 9 });

    expect(dataOf<{ costPct: number }>(tiles.sellCost).costPct).toBeGreaterThan(0);
    expect(dataOf<{ items: { age: string; symbol: string }[] }>(tiles.news).items.length).toBeGreaterThan(0);

    const noticed = dataOf<{ payments: { symbol: string; firstToAddress: boolean | null }[] }>(tiles.noticed);
    expect(noticed.payments[0]).toMatchObject({ symbol: "JTO", firstToAddress: true });
  });

  it("asks each shared source once and caps the per-coin calls", async () => {
    const cg = coingecko();
    await resolved(getDashboard(deps(cg), { address: JITO, network: "mainnet" }));
    const paths = cg.calls.map((c) => c.url.pathname.replace("/api/v3", ""));
    const count = (re: RegExp) => paths.filter((p) => re.test(p)).length;

    expect(count(/\/balances$/)).toBe(1);
    expect(count(/\/transfers$/)).toBe(1);
    expect(count(/\/market_chart$/)).toBeLessThanOrEqual(10);
    expect(count(/\/pools$/)).toBeLessThanOrEqual(8);
    expect(count(/^\/news$/)).toBeLessThanOrEqual(3);
    expect(count(/market_chart$/)).toBeGreaterThan(0);
    const chartCall = cg.calls.find((c) => c.url.pathname.endsWith("/market_chart"));
    expect(chartCall?.url.searchParams.get("days")).toBe("90");
  });

  it("when a window was cut short, makes no claim about a first payment", async () => {
    // The recorded Pyth page always has a next cursor, so the page cap stops us.
    const cg = coingecko({}, "wallet-transfers-30d-pyth_unix");
    const tiles = await resolved(getDashboard(deps(cg), { address: JITO, network: "mainnet" }));
    const noticed = dataOf<{ payments: { firstToAddress: boolean | null }[]; truncated: boolean }>(tiles.noticed);
    expect(noticed.truncated).toBe(true);
    expect(noticed.payments.every((p) => p.firstToAddress === null)).toBe(true);
    expect(dataOf<{ truncated: boolean }>(tiles.moneyFlow).truncated).toBe(true);
  });

  it("one failing source shows an error on its own tile only", async () => {
    const cg = coingecko({ news: () => new Response("", { status: 500 }) });
    const tiles = await resolved(getDashboard(deps(cg), { address: JITO, network: "mainnet" }));

    expect(tiles.news).toEqual({ status: "error", message: "CoinGecko answered with an error (HTTP 500)." });
    const others = Object.entries(tiles).filter(([name]) => name !== "news");
    expect(others.map(([, t]) => t.status)).toEqual(Array(8).fill("ok"));
  });

  it("when the balances fail, the tiles that need them fail and the market tile does not", async () => {
    const cg = coingecko({ balances: () => new Response("", { status: 429 }) });
    const tiles = await resolved(getDashboard(deps(cg), { address: JITO, network: "mainnet" }));

    expect(tiles.totalValue.status).toBe("error");
    expect(tiles.holdings.status).toBe("error");
    expect(tiles.valueHistory.status).toBe("error");
    expect(tiles.moneyFlow.status).toBe("error");
    expect(tiles.noticed.status).toBe("error");
    expect(tiles.market.status).toBe("ok");
    expect(JSON.stringify(tiles)).not.toContain(TEST_KEY);
  });

  it("without pools for any coin, the cost tile says there is not enough pool data", async () => {
    const cg = coingecko({ pools: () => json({ data: [] }) });
    const tiles = await resolved(getDashboard(deps(cg), { address: JITO, network: "mainnet" }));
    expect(tiles.sellCost).toEqual({ status: "unavailable", reason: "Not enough pool data to estimate this." });
  });
});

describe("getDashboard, devnet (recorded devnet vault, 2026-12-04)", () => {
  it("values the RPC balances at mainnet prices and marks the onchain tiles unavailable", async () => {
    const cg = coingecko();
    const tiles = await resolved(
      getDashboard(deps(cg, ["devnet-balance-vault", "devnet-token-accounts-vault-token", "devnet-token-accounts-vault-token2022"]), {
        address: DEVNET_VAULT,
        network: "devnet",
      }),
    );

    const total = dataOf<{ totalUsd: number; holdingCount: number }>(tiles.totalValue);
    expect(total.holdingCount).toBe(1);
    expect(total.totalUsd).toBeCloseTo(0.01 * 67.19, 6); // 0.01 SOL at the recorded price
    expect(tiles.moneyFlow.status).toBe("unavailable");
    expect(tiles.sellCost.status).toBe("unavailable");
    expect(tiles.noticed.status).toBe("unavailable");
    for (const name of ["totalValue", "valueHistory", "stableShare", "holdings", "market", "news"] as const) {
      expect(tiles[name].status, name).toBe("ok");
    }

    const paths = cg.calls.map((c) => c.url.pathname);
    // The only onchain read on devnet is the optional token-image lookup (mainnet mints only; the devnet-only mints are simply unknown to it).
    expect(paths.filter((p) => p.includes("/onchain/") && !p.includes("/tokens/multi/"))).toEqual([]);
  });
});

describe("getDashboard, holding images are optional", () => {
  it("keeps the Holdings tile ok, without images, when the image read fails", async () => {
    const cg = coingecko({ images: () => new Response("no", { status: 500 }) });
    const tiles = await resolved(getDashboard(deps(cg), { address: JITO, network: "mainnet" }));
    const listed = dataOf<{ top: { imageUrl: string | null }[] }>(tiles.holdings).top;
    expect(listed).toHaveLength(8);
    expect(listed.every((h) => h.imageUrl === null)).toBe(true);
  });
});
