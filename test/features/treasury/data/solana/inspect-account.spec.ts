import { describe, expect, it } from "vitest";

import { InvalidAddressError } from "@/features/treasury/data/solana/errors";
import { inspectSolanaAccount } from "@/features/treasury/data/solana/inspect-account";
import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";

import { TEST_RPC_URL, fakeRpc } from "./fake-rpc";

function rpcServing(...files: string[]) {
  const fake = fakeRpc(files);
  return { rpc: createSolanaRpc({ url: TEST_RPC_URL, fetch: fake.fetch }), calls: fake.calls };
}

describe("inspectSolanaAccount (recorded mainnet/devnet accounts, 2026-12-04)", () => {
  it("system-owned, no data: wallet", async () => {
    const { rpc } = rpcServing("account-pyth-vault");
    const result = await inspectSolanaAccount(rpc, "mainnet", "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2");
    expect(result).toMatchObject({ kind: "wallet", network: "mainnet", owner: "11111111111111111111111111111111", dataLength: 0 });
    expect(result.lamports).toBeGreaterThan(0);
  });

  it("Squads v4 multisig: threshold, members and vault 0", async () => {
    const { rpc } = rpcServing("account-pyth-multisig");
    const result = await inspectSolanaAccount(rpc, "mainnet", "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW");
    expect(result).toMatchObject({
      kind: "squads_multisig",
      multisig: { threshold: 6, memberCount: 8, voterCount: 8, vaultIndex: 0, vaultAddress: "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2" },
    });
  });

  it("devnet Squads multisig, 2 of 3", async () => {
    const { rpc } = rpcServing("devnet-account-multisig");
    const result = await inspectSolanaAccount(rpc, "devnet", "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc");
    expect(result).toMatchObject({
      kind: "squads_multisig",
      network: "devnet",
      multisig: { threshold: 2, voterCount: 3, memberCount: 4, vaultAddress: "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn" },
    });
  });

  it("SPL and Token-2022 mints: token_mint", async () => {
    const { rpc } = rpcServing("account-usdc-mint", "account-pyusd-mint-token-2022");
    expect((await inspectSolanaAccount(rpc, "mainnet", "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v")).kind).toBe("token_mint");
    expect((await inspectSolanaAccount(rpc, "mainnet", "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo")).kind).toBe("token_mint");
  });

  it("executable: program; its data account: other_account", async () => {
    const { rpc } = rpcServing("account-squads-program", "account-squads-programdata");
    expect((await inspectSolanaAccount(rpc, "mainnet", "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf")).kind).toBe("program");
    expect((await inspectSolanaAccount(rpc, "mainnet", "Fy3YMJCvwbAXUgUM5b91ucUVA3jYzwWLHL3MwBqKsh8n")).kind).toBe("other_account");
  });

  it("no account: empty_account", async () => {
    const { rpc } = rpcServing("account-missing");
    const result = await inspectSolanaAccount(rpc, "mainnet", "HAioGt6j4sKiwTgqd2ygpiiyRLaPGuNHAFMLBREBkVwh");
    expect(result).toMatchObject({ kind: "empty_account", owner: null, lamports: 0, dataLength: 0 });
  });

  it("rejects a non-address before calling the RPC", async () => {
    const { rpc, calls } = rpcServing();
    await expect(inspectSolanaAccount(rpc, "mainnet", "asdsada")).rejects.toBeInstanceOf(InvalidAddressError);
    expect(calls).toHaveLength(0);
  });
});
