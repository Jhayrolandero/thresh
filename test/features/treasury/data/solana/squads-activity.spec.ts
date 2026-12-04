import { describe, expect, it } from "vitest";

import { createSolanaRpc, type FetchLike } from "@/features/treasury/data/solana/solana-rpc";
import { squadsActivity } from "@/features/treasury/data/solana/squads-activity";

import { TEST_RPC_URL, fakeRpc } from "./fake-rpc";

const rpcFor = (fetch: FetchLike) => createSolanaRpc({ url: TEST_RPC_URL, fetch, sleep: async () => {} });

describe("squadsActivity (recorded mainnet transactions, 2026-12-04)", () => {
  it("proves a vault: Squads executes list it as non-signer and its multisig derives to it", async () => {
    const fake = fakeRpc(["signatures-raydium-upgrade-vault", "transactions-raydium-upgrade-vault"]);
    const result = await squadsActivity(rpcFor(fake.fetch), "mainnet", "FytDrVzDybM1TwFQPGb8qaxZR7dBCzNeqT3vtQsceZQK");

    expect(result).toMatchObject({
      verdict: "vault",
      network: "mainnet",
      vaultOf: { multisig: "tr8rgazUrZzgdkfc6Q622nVJHMMzh29trdBE2uBHb4u", vaultIndex: 0 },
    });
    // Stops at the first proof (the newest transaction here).
    expect(fake.calls.filter((c) => c.method === "getTransaction")).toHaveLength(1);
  });

  it("does not call a member wallet a vault: it signed the Squads transactions", async () => {
    const fake = fakeRpc(["signatures-pyth-member", "transactions-pyth-member"]);
    const result = await squadsActivity(rpcFor(fake.fetch), "mainnet", "3ouXHhNH6QgyxDRLmjgCddbTqYBkPSufLiLgTp2BVy2p");
    expect(result.verdict).toBe("member");
    expect(result.squadsTransactions).toBeGreaterThan(0);
    expect(result.vaultOf).toBeUndefined();
  });

  it("reports none for the Pyth ops vault: its recent transactions are DCA fills", async () => {
    const fake = fakeRpc(["signatures-pyth-vault", "transactions-pyth-vault"]);
    const result = await squadsActivity(rpcFor(fake.fetch), "mainnet", "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2");
    expect(result).toMatchObject({ verdict: "none", signaturesChecked: 6, transactionsRead: 6, squadsTransactions: 0 });
  });

  it("reports unknown when no transaction could be read (rate limited)", async () => {
    const signatures = fakeRpc(["signatures-pyth-vault"]);
    const fetch: FetchLike = async (url, init) => {
      const { method } = JSON.parse(String(init.body)) as { method: string };
      if (method === "getTransaction") return new Response("", { status: 429 });
      return signatures.fetch(url, init);
    };
    const result = await squadsActivity(rpcFor(fetch), "mainnet", "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2");
    expect(result).toMatchObject({ verdict: "unknown", transactionsRead: 0 });
  });
});
