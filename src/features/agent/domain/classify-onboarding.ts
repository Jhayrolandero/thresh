import type { AddressCandidate } from "@/features/treasury/domain/address-candidates";
import type { AccountInspection } from "@/features/treasury/domain/solana-account";

import type { OnboardResult } from "./onboarding";

export type OnboardEvidence = {
  candidates: AddressCandidate[];
  /** Successful inspections only, any network. */
  inspections: AccountInspection[];
};

export type Classification = Omit<OnboardResult, "summary">;

const WATCHABLE = new Set(["wallet", "squads_multisig"]);

/**
 * Decides the kind from tool results alone. Per candidate: its mainnet
 * account if it exists, else its devnet account, else empty. Across
 * candidates (text order): the first watchable one, else the first decided
 * one. Null when candidates exist but none could be inspected.
 */
export function classifyOnboarding(evidence: OnboardEvidence): Classification | null {
  if (evidence.candidates.length === 0) return { kind: "not_an_address" };

  const decided = evidence.candidates
    .map((candidate) => decideCandidate(candidate.address, evidence.inspections))
    .filter((inspection): inspection is AccountInspection => inspection !== null);
  const chosen = decided.find((inspection) => WATCHABLE.has(inspection.kind)) ?? decided[0];
  if (!chosen) return null;

  return {
    kind: chosen.kind,
    address: chosen.address,
    network: chosen.network,
    ...(chosen.multisig ? { vaultAddress: chosen.multisig.vaultAddress } : {}),
  };
}

function decideCandidate(address: string, inspections: AccountInspection[]): AccountInspection | null {
  const on = (network: string) => inspections.find((i) => i.address === address && i.network === network);
  const mainnet = on("mainnet");
  const devnet = on("devnet");
  if (mainnet && mainnet.kind !== "empty_account") return mainnet;
  if (devnet && devnet.kind !== "empty_account") return devnet;
  return mainnet ?? devnet ?? null;
}
