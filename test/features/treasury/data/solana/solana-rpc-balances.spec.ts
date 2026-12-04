import { describe, expect, it } from "vitest";

import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";

import { TEST_RPC_URL, fakeRpc } from "./fake-rpc";

const VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const HOLDER = "3XftR1J3kexxQAq3Schgj8eJPo4gBwZzQuM4y7Uvp6Wa";
const DEVNET_USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";

function rpcServing(...files: string[]) {
  const fake = fakeRpc(files);
  return { rpc: createSolanaRpc({ url: TEST_RPC_URL, fetch: fake.fetch }), calls: fake.calls };
}

describe("getBalance (recorded devnet, 2026-12-04)", () => {
  it("returns lamports", async () => {
    const { rpc, calls } = rpcServing("devnet-balance-vault", "devnet-balance-usdc-holder");
    expect(await rpc.getBalance(VAULT)).toBe(10_000_000);
    expect(await rpc.getBalance(HOLDER)).toBe(5_447_290_640);
    expect(calls[0]).toMatchObject({ method: "getBalance", params: [VAULT, { commitment: "confirmed" }] });
  });
});

describe("getTokenBalances (recorded devnet, 2026-12-04)", () => {
  it("asks both token programs, and gives nothing for an owner with no tokens", async () => {
    const { rpc, calls } = rpcServing("devnet-token-accounts-vault-token", "devnet-token-accounts-vault-token2022");
    expect(await rpc.getTokenBalances(VAULT)).toEqual([]);
    expect(calls.map((c) => (c.params[1] as { programId: string }).programId)).toEqual([
      "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
      "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb",
    ]);
  });

  it("gives one balance per mint and leaves out empty token accounts", async () => {
    // 12 token accounts, two mints; only one account holds anything (3 devnet USDC).
    const { rpc } = rpcServing("devnet-token-accounts-usdc-holder-token", "devnet-token-accounts-usdc-holder-token2022");
    expect(await rpc.getTokenBalances(HOLDER)).toEqual([{ mint: DEVNET_USDC, amountRaw: "3000000", decimals: 6 }]);
  });

  it("fails when a token program call fails, rather than showing half a treasury", async () => {
    const { rpc } = rpcServing("devnet-token-accounts-usdc-holder-token");
    await expect(rpc.getTokenBalances(HOLDER)).rejects.toThrow();
  });
});
