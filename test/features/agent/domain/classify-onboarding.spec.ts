import { describe, expect, it } from "vitest";

import { classifyOnboarding, undecidedReason } from "@/features/agent/domain/classify-onboarding";
import type { AddressCandidate } from "@/features/treasury/domain/address-candidates";
import type { AccountInspection, AccountKind, SolanaNetwork } from "@/features/treasury/domain/solana-account";

const A = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const B = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";

const candidates = (...addresses: string[]): AddressCandidate[] => addresses.map((address) => ({ address, source: "text" }));

function seen(address: string, network: SolanaNetwork, kind: AccountKind): AccountInspection {
  return { address, network, kind, owner: null, executable: false, lamports: 0, dataLength: 0 };
}

describe("Thresh's own wallet", () => {
  it("is thresh_wallet from the address alone, with no inspection and no undecided state", () => {
    const evidence = { candidates: candidates(A), inspections: [], own: new Set([A]) };
    expect(classifyOnboarding(evidence)).toEqual({ kind: "thresh_wallet", address: A, network: "mainnet" });
  });

  it("is never preferred over a watchable address next to it", () => {
    const evidence = { candidates: candidates(A, B), inspections: [seen(B, "mainnet", "wallet")], own: new Set([A]) };
    expect(classifyOnboarding(evidence)).toMatchObject({ kind: "wallet", address: B });
  });
});

describe("classifyOnboarding", () => {
  it("empty on both networks: empty_account, and no claim that it is on devnet", () => {
    const evidence = { candidates: candidates(A), inspections: [seen(A, "mainnet", "empty_account"), seen(A, "devnet", "empty_account")] };
    expect(classifyOnboarding(evidence)).toEqual({ kind: "empty_account", address: A, network: "mainnet" });
  });

  it("empty on mainnet, an account on devnet: the devnet account", () => {
    const evidence = { candidates: candidates(A), inspections: [seen(A, "mainnet", "empty_account"), seen(A, "devnet", "wallet")] };
    expect(classifyOnboarding(evidence)).toMatchObject({ kind: "wallet", network: "devnet" });
  });

  it("empty on mainnet with no devnet answer: undecided (devnet unreachable), not empty", () => {
    const evidence = { candidates: candidates(A), inspections: [seen(A, "mainnet", "empty_account")] };
    expect(classifyOnboarding(evidence)).toBeNull();
    expect(undecidedReason(evidence)).toBe("devnet_unreachable");
  });

  it("mainnet unread: undecided even when devnet has an account (mainnet would win)", () => {
    const evidence = { candidates: candidates(A), inspections: [seen(A, "devnet", "wallet")] };
    expect(classifyOnboarding(evidence)).toBeNull();
    expect(undecidedReason(evidence)).toBe("unreachable");
  });

  it("a watchable candidate wins over an undecided one", () => {
    const evidence = { candidates: candidates(B, A), inspections: [seen(A, "mainnet", "wallet")] };
    expect(classifyOnboarding(evidence)).toMatchObject({ kind: "wallet", address: A });
  });

  it("no watchable candidate and one undecided: undecided (the unread one could be the treasury)", () => {
    const evidence = { candidates: candidates(B, A), inspections: [seen(B, "mainnet", "token_mint")] };
    expect(classifyOnboarding(evidence)).toBeNull();
  });

  it("every candidate decided and none watchable: the first one", () => {
    const evidence = {
      candidates: candidates(B, A),
      inspections: [seen(B, "mainnet", "token_mint"), seen(A, "mainnet", "program")],
    };
    expect(classifyOnboarding(evidence)).toMatchObject({ kind: "token_mint", address: B });
  });
});

describe("pinned networks (per address)", () => {
  it("a pinned address is decided on its network alone, with no fallback to mainnet", () => {
    const evidence = { candidates: candidates(A), inspections: [seen(A, "devnet", "wallet")], pinnedNetworks: new Map([[A, "devnet" as const]]) };
    expect(classifyOnboarding(evidence)).toMatchObject({ kind: "wallet", address: A, network: "devnet" });
  });

  it("a pinned address keeps its pin next to an unpinned one: each is decided its own way", () => {
    // A is pinned to devnet (nothing read on mainnet); B is unpinned and read mainnet first.
    const evidence = {
      candidates: candidates(A, B),
      inspections: [seen(A, "devnet", "wallet"), seen(B, "mainnet", "token_mint")],
      pinnedNetworks: new Map([[A, "devnet" as const]]),
    };
    expect(classifyOnboarding(evidence)).toMatchObject({ kind: "wallet", address: A, network: "devnet" });
  });

  it("the unpinned address next to a pinned one still needs both networks to be called empty", () => {
    const evidence = {
      candidates: candidates(B, A),
      inspections: [seen(A, "devnet", "token_mint"), seen(B, "mainnet", "empty_account")],
      pinnedNetworks: new Map([[A, "devnet" as const]]),
    };
    expect(classifyOnboarding(evidence)).toBeNull();
    expect(undecidedReason(evidence)).toBe("devnet_unreachable");
  });

  it("a pinned address whose network could not be read is undecided, with no devnet_unreachable claim", () => {
    const evidence = { candidates: candidates(A), inspections: [], pinnedNetworks: new Map([[A, "devnet" as const]]) };
    expect(classifyOnboarding(evidence)).toBeNull();
    expect(undecidedReason(evidence)).toBe("unreachable");
  });
});
