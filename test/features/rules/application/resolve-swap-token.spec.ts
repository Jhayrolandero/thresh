import { describe, expect, it } from "vitest";

import { createTokenResolver, type TokenLookup } from "@/features/rules/application/resolve-swap-token";
import { createCoinGeckoClient } from "@/features/treasury/data/coingecko/coingecko-client";

import { TEST_KEY, fakeFetch, fixture, json } from "../../treasury/data/coingecko/fake-fetch";

const JUP_MINT = "JUPyiwrYJFskUPiHa7hkeR8VUtAeFoSYbKedZNsDvCN";
/** Coin pages recorded 2026-12-04 (test/fixtures/coingecko/README.md). */
const RECORDED_COINS = new Set(["jupiter-exchange-solana", "jupiter", "pepe", "based-pepe", "bonk"]);

/** The real client on a fetch serving the recorded CoinGecko answers; anything not recorded is a 404. */
function recordedResolver() {
  const fake = fakeFetch((url) => {
    const path = url.pathname.replace("/api/v3", "");
    if (path === "/search") return json(fixture(`search-${url.searchParams.get("query")?.toLowerCase()}`));
    if (path === `/coins/solana/contract/${JUP_MINT}`) return json(fixture("coin-by-contract-jup"));
    const id = /^\/coins\/([^/]+)$/.exec(path)?.[1];
    if (id && RECORDED_COINS.has(id)) return json(fixture(`coin-${id}`));
    return json({ error: "coin not found" }, { status: 404 });
  });
  return { resolve: createTokenResolver(createCoinGeckoClient({ apiKey: TEST_KEY, fetch: fake.fetch })), calls: fake.calls };
}

describe("createTokenResolver (recorded CoinGecko answers, 2026-12-04)", () => {
  it("a ticker: the one coin of that symbol with a Solana token", async () => {
    const { resolve } = recordedResolver();
    // Two coins are called JUP; only Jupiter (jupiter-exchange-solana) has a Solana token.
    expect(await resolve("JUP")).toEqual({ ok: true, token: { symbol: "JUP", mint: JUP_MINT, decimals: 6 } });
  });

  it("a name works too", async () => {
    const { resolve } = recordedResolver();
    expect(await resolve("bonk")).toEqual({ ok: true, token: { symbol: "BONK", mint: "DezXAZ8z7PnrnRJjz3wXBoRgixCa6xjnB7YaB1pPB263", decimals: 5 } });
  });

  it("a mint address is looked up directly", async () => {
    const { resolve, calls } = recordedResolver();
    expect(await resolve(JUP_MINT)).toEqual({ ok: true, token: { symbol: "JUP", mint: JUP_MINT, decimals: 6 } });
    expect(calls.map((c) => c.url.pathname)).toEqual([`/api/v3/coins/solana/contract/${JUP_MINT}`]);
  });

  it("a mint CoinGecko doesn't know is refused", async () => {
    const { resolve } = recordedResolver();
    expect(await resolve("W6G1dJmVNb7VhS3i9LdsQXzAtoviowTsGDZhzMnS4h3")).toEqual({ ok: false, reason: "CoinGecko doesn't know a Solana token at that mint address." });
  });

  it("SOL and the dollar stablecoins need no lookup", async () => {
    const { resolve, calls } = recordedResolver();
    expect(await resolve("sol")).toEqual({ ok: true, token: { symbol: "SOL", mint: "So11111111111111111111111111111111111111112", decimals: 9 } });
    expect(await resolve("USDC")).toMatchObject({ ok: true, token: { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 } });
    expect(calls).toHaveLength(0);
  });

  it("a token with no Solana mint is refused, asking for a fuller name or the mint", async () => {
    const { resolve } = recordedResolver();
    expect(await resolve("PEPE")).toEqual({
      ok: false,
      reason: "CoinGecko lists no Solana token called PEPE. Name it more exactly (its full name), or paste its Solana mint address.",
    });
  });

  it("several Solana tokens of that name are refused as ambiguous (synthetic: two tokens, as CoinGecko lists for GOAT)", async () => {
    const lookup: TokenLookup = {
      searchCoins: async () => [
        { coinId: "goat-a", symbol: "GOAT", name: "Goatseus Maximus", rank: 300 },
        { coinId: "goat-b", symbol: "GOAT", name: "Goat Coin", rank: null },
      ],
      getSolanaToken: async (id) => ({ coinId: id, symbol: "GOAT", name: id === "goat-a" ? "Goatseus Maximus" : "Goat Coin", mint: `${id}-mint`, decimals: 6 }),
      getSolanaTokenByMint: async () => null,
    };
    expect(await createTokenResolver(lookup)("GOAT")).toEqual({
      ok: false,
      reason: "Several Solana tokens are called GOAT (Goatseus Maximus, Goat Coin). Name it more exactly (its full name), or paste its Solana mint address.",
    });
  });

  it("nothing named: refused", async () => {
    const { resolve } = recordedResolver();
    expect((await resolve("  ")).ok).toBe(false);
  });
});
