import { describe, expect, it } from "vitest";

import { runOnboarding } from "@/features/agent/application/onboarding-agent";
import type { OnboardingDeps } from "@/features/agent/application/onboarding-session";
import { createSolanaRpc } from "@/features/treasury/data/solana/solana-rpc";

import { fakeRpc } from "../../treasury/data/solana/fake-rpc";
import { failingModel } from "./scripted-model";

const MULTISIG = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";
const DEVNET_MULTISIG = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";

/** The same Squad address answers on both networks (a test double: a Squad address that exists on mainnet and devnet). */
function bothNetworks() {
  const mainnet = fakeRpc(["account-pyth-multisig"]);
  const devnet = fakeRpc(["account-pyth-multisig"]);
  const deps: OnboardingDeps = {
    rpc: {
      mainnet: createSolanaRpc({ url: "https://rpc.test", fetch: mainnet.fetch, sleep: async () => {} }),
      devnet: createSolanaRpc({ url: "https://rpc.test", fetch: devnet.fetch, sleep: async () => {} }),
    },
    getHoldings: async () => {
      throw new Error("no CoinGecko in this test");
    },
    now: () => 0,
  };
  return { deps, calls: { mainnet: mainnet.calls, devnet: devnet.calls } };
}

describe("a card's network is kept when its Squad is checked (runOnboarding network)", () => {
  it("without a pin an address on both networks is checked on mainnet", async () => {
    const { deps, calls } = bothNetworks();
    const run = await runOnboarding({ text: MULTISIG, deps, model: () => failingModel() });
    expect(run.result).toMatchObject({ kind: "squads_multisig", network: "mainnet", vaultAddress: VAULT });
    expect(calls.devnet).toEqual([]);
  });

  it("a devnet card starts onboarding on devnet and never reads mainnet", async () => {
    const { deps, calls } = bothNetworks();
    const run = await runOnboarding({ text: MULTISIG, network: "devnet", deps, model: () => failingModel() });
    expect(run.result).toMatchObject({ kind: "squads_multisig", address: MULTISIG, network: "devnet", vaultAddress: VAULT });
    expect(calls.mainnet).toEqual([]);
    expect(run.steps.map((s) => s.target ?? "").filter((t) => t.includes("·"))).toEqual([`${MULTISIG.slice(0, 4)}…${MULTISIG.slice(-4)} · devnet`]);
  });

  it("a mainnet card checks mainnet only, even when mainnet has no account and devnet has one", async () => {
    const mainnet = fakeRpc(["account-devnet-multisig-on-mainnet"]);
    const devnet = fakeRpc(["devnet-account-multisig"]);
    const deps: OnboardingDeps = {
      rpc: {
        mainnet: createSolanaRpc({ url: "https://rpc.test", fetch: mainnet.fetch, sleep: async () => {} }),
        devnet: createSolanaRpc({ url: "https://rpc.test", fetch: devnet.fetch, sleep: async () => {} }),
      },
      getHoldings: async () => {
        throw new Error("no CoinGecko in this test");
      },
      now: () => 0,
    };
    const run = await runOnboarding({ text: DEVNET_MULTISIG, network: "mainnet", deps, model: () => failingModel() });
    expect(devnet.calls).toEqual([]);
    expect(run.result).toMatchObject({ kind: "empty_account", network: "mainnet" });
  });

  it("the pin applies to the latest message's addresses only: a plain question is unaffected", async () => {
    const { deps, calls } = bothNetworks();
    const run = await runOnboarding({ text: "what is a Squads multisig?", network: "devnet", deps, model: () => failingModel() });
    expect(run.result).toBeNull();
    expect(calls.mainnet).toEqual([]);
    expect(calls.devnet).toEqual([]);
  });
});
