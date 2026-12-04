import { describe, expect, it } from "vitest";

import { createSolanaRpc, type FetchLike } from "@/features/treasury/data/solana/solana-rpc";
import { squadsActivity } from "@/features/treasury/data/solana/squads-activity";

import { TEST_RPC_URL, fakeRpc } from "./fake-rpc";

const rpcFor = (fetch: FetchLike) => createSolanaRpc({ url: TEST_RPC_URL, fetch, sleep: async () => {} });

/** The recorded answers, except getTransaction call number n (1-based) and later answer with the given status. */
function failingFrom(files: string[], n: number, status: number, only = false): FetchLike {
  const recorded = fakeRpc(files);
  let transactions = 0;
  return async (url, init) => {
    const { method } = JSON.parse(String(init.body)) as { method: string };
    if (method === "getTransaction") {
      transactions += 1;
      if (only ? transactions === n : transactions >= n) return new Response("", { status });
    }
    return recorded.fetch(url, init);
  };
}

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

  it("one unreadable transaction makes it unknown, not none, with the count read", async () => {
    const fetch = failingFrom(["signatures-pyth-vault", "transactions-pyth-vault"], 3, 500, true);
    const result = await squadsActivity(rpcFor(fetch), "mainnet", "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2");
    expect(result).toMatchObject({ verdict: "unknown", signaturesChecked: 6, transactionsRead: 5, squadsTransactions: 0 });
  });

  it("rate limited partway: unknown with what was read before it stopped", async () => {
    const fetch = failingFrom(["signatures-pyth-vault", "transactions-pyth-vault"], 5, 429);
    const result = await squadsActivity(rpcFor(fetch), "mainnet", "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2");
    expect(result).toMatchObject({ verdict: "unknown", signaturesChecked: 6, transactionsRead: 4 });
  });

  it("a member stays a member on a partial read: one signed Squads transaction proves it is not a vault", async () => {
    const fetch = failingFrom(["signatures-pyth-member", "transactions-pyth-member"], 6, 500, true);
    const result = await squadsActivity(rpcFor(fetch), "mainnet", "3ouXHhNH6QgyxDRLmjgCddbTqYBkPSufLiLgTp2BVy2p");
    expect(result.verdict).toBe("member");
  });

  it("an aborted signal stops the reads and throws", async () => {
    const fake = fakeRpc(["signatures-pyth-vault", "transactions-pyth-vault"]);
    const controller = new AbortController();
    controller.abort();
    await expect(
      squadsActivity(rpcFor(fake.fetch), "mainnet", "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2", { signal: controller.signal }),
    ).rejects.toThrow("cancelled");
    expect(fake.calls).toHaveLength(0);
  });
});
