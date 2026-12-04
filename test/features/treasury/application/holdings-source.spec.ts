import { describe, expect, it } from "vitest";

import { devnetHoldings, loadHoldings } from "@/features/treasury/application/holdings-source";
import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";

import { TEST_RPC_URL, fakeRpc } from "../data/solana/fake-rpc";

const HOLDER = "3XftR1J3kexxQAq3Schgj8eJPo4gBwZzQuM4y7Uvp6Wa";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const SOL_PRICE = { coinId: "solana", usd: 100, change24hPct: 2 };
const USDC_PRICE = { coinId: "usd-coin", usd: 0.9991, change24hPct: -0.02 };

describe("devnetHoldings", () => {
  it("values SOL and devnet USDC at the mainnet coin's price", () => {
    const snapshot = devnetHoldings(2_500_000_000, [{ mint: DEVNET_USDC, amountRaw: "3000000", decimals: 6 }], [SOL_PRICE, USDC_PRICE]);
    expect(snapshot.holdingCount).toBe(2);
    expect(snapshot.holdings[0]).toMatchObject({ symbol: "SOL", tokenType: "native", balance: 2.5, valueUsd: 250, priceChange24hPct: 2, coingeckoCoinId: "solana" });
    expect(snapshot.holdings[1]).toMatchObject({ symbol: "USDC", tokenAddress: DEVNET_USDC, balance: 3, coingeckoCoinId: "usd-coin" });
    expect(snapshot.holdings[1].valueUsd).toBeCloseTo(2.9973, 6);
    expect(snapshot.totalValueUsd).toBeCloseTo(252.9973, 6);
  });

  it("shows a mint we cannot match, unpriced, and a missing price as unpriced (never 0)", () => {
    const snapshot = devnetHoldings(0, [{ mint: "SomeOtherDevnetMint111111111111111111111111111", amountRaw: "5", decimals: 0 }], []);
    expect(snapshot.holdings).toHaveLength(1);
    expect(snapshot.holdings[0]).toMatchObject({ symbol: null, priceUsd: null, valueUsd: null, balance: 5 });
    expect(snapshot.totalValueUsd).toBe(0);

    const unpricedSol = devnetHoldings(1_000_000_000, [], []);
    expect(unpricedSol.holdings[0]).toMatchObject({ symbol: "SOL", valueUsd: null });
  });
});

describe("loadHoldings on devnet (recorded devnet balances, 2026-12-04)", () => {
  it("reads the RPC, then asks CoinGecko for the prices of the coins it found", async () => {
    const fake = fakeRpc(["devnet-balance-usdc-holder", "devnet-token-accounts-usdc-holder-token", "devnet-token-accounts-usdc-holder-token2022"]);
    const asked: string[][] = [];
    const snapshot = await loadHoldings(
      {
        solana: createSolanaRpc({ url: TEST_RPC_URL, fetch: fake.fetch }),
        coingecko: {
          getWalletBalances: async () => {
            throw new Error("devnet must not call CoinGecko wallet balances");
          },
          getSimplePrices: async (ids) => {
            asked.push(ids);
            return [SOL_PRICE, USDC_PRICE];
          },
        },
      },
      HOLDER,
      "devnet",
    );
    expect(asked).toEqual([["solana", "usd-coin"]]);
    expect(snapshot.holdings.map((h) => h.symbol)).toEqual(["SOL", "USDC"]);
    expect(snapshot.holdings[0].balance).toBeCloseTo(5.44729064, 8);
  });
});
