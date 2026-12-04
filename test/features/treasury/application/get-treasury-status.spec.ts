import { describe, expect, it } from "vitest";

import { getTreasuryStatus } from "@/features/treasury/application/get-treasury-status";
import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";

import { TEST_RPC_URL, fakeRpc } from "../data/solana/fake-rpc";

function statusFor(files: string[]) {
  const rpc = createSolanaRpc({ url: TEST_RPC_URL, fetch: fakeRpc(files).fetch, sleep: async () => {} });
  return (address: string, network: "mainnet" | "devnet") => getTreasuryStatus({ solana: rpc, now: () => 1234 }, { address, network });
}

describe("getTreasuryStatus (recorded accounts, 2026-12-04)", () => {
  it("reads the threshold of a multisig address directly", async () => {
    const status = await statusFor(["account-pyth-multisig"])("F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW", "mainnet");
    expect(status).toEqual({ checkedAt: 1234, squads: { threshold: 6, of: 8 } });
  });

  it("counts voters, not proposers: the devnet multisig has 4 members and 3 voters", async () => {
    const status = await statusFor(["devnet-account-multisig"])("3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc", "devnet");
    expect(status.squads).toEqual({ threshold: 2, of: 3 });
  });

  it("proves a vault from its Squads transactions, then reads its multisig", async () => {
    // The Raydium upgrade vault's newest transaction is a Squads execute by multisig tr8rgazU…
    const status = await statusFor([
      "account-raydium-upgrade-vault",
      "signatures-raydium-upgrade-vault",
      "transactions-raydium-upgrade-vault",
      "account-raydium-multisig",
    ])("FytDrVzDybM1TwFQPGb8qaxZR7dBCzNeqT3vtQsceZQK", "mainnet");
    expect(status.squads).toMatchObject({ threshold: expect.any(Number), of: expect.any(Number) });
    expect(status.squads?.threshold).toBeLessThanOrEqual(status.squads?.of ?? 0);
  });

  it("gives no badge for a vault whose multisig cannot be read", async () => {
    const status = await statusFor([
      "account-raydium-upgrade-vault",
      "signatures-raydium-upgrade-vault",
      "transactions-raydium-upgrade-vault",
    ])("FytDrVzDybM1TwFQPGb8qaxZR7dBCzNeqT3vtQsceZQK", "mainnet");
    expect(status.squads).toBeNull();
  });

  it("gives no badge for a wallet with no Squads activity (the Pyth ops vault reads as none)", async () => {
    const status = await statusFor(["account-pyth-vault", "signatures-pyth-vault", "transactions-pyth-vault"])(
      "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2",
      "mainnet",
    );
    expect(status).toEqual({ checkedAt: 1234, squads: null });
  });

  it("gives no badge when the RPC fails", async () => {
    const status = await statusFor([])("GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2", "mainnet");
    expect(status.squads).toBeNull();
  });
});
