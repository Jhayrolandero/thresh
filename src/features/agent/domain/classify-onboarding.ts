import type { AddressCandidate } from "@/features/treasury/domain/address-candidates";
import type { AccountInspection, SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { OnboardResult } from "./onboarding";

export type OnboardEvidence = {
  candidates: AddressCandidate[];
  /** Successful inspections only, any network. */
  inspections: AccountInspection[];
  /** Thresh's own wallets: an address in here is classified from the address alone. */
  own?: ReadonlySet<string>;
  /**
   * Networks pinned per address (a Squad card's network, or the page's own treasury): such an address is decided
   * from that network's account alone, with no fallback to the other one. An address with no entry is decided
   * mainnet first, then devnet, whatever the others in the same message are pinned to.
   */
  pinnedNetworks?: ReadonlyMap<string, SolanaNetwork>;
};

export type Classification = Omit<OnboardResult, "summary">;

/** Why no kind could be decided: devnet could not be asked after mainnet said "no account", or a lookup failed. */
export type UndecidedReason = "devnet_unreachable" | "unreachable";

const WATCHABLE = new Set(["wallet", "squads_multisig"]);

/**
 * Decides the kind from tool results alone, claiming only what they show.
 * Per candidate: its mainnet account if it exists; else its devnet account
 * (which may also be empty); undecided when mainnet could not be read, or
 * mainnet is empty and devnet could not be read. Across candidates (text
 * order): the first watchable one (Thresh's own wallet is decided from the address and is never watchable); else, if any candidate is undecided,
 * nothing (it could be the treasury); else the first one. Null means
 * undecided.
 */
export function classifyOnboarding(evidence: OnboardEvidence): Classification | null {
  if (evidence.candidates.length === 0) return { kind: "not_an_address" };

  const decisions = evidence.candidates.map((candidate): Classification | null => {
    if (evidence.own?.has(candidate.address)) return { kind: "thresh_wallet", address: candidate.address, network: "mainnet" };
    const pin = evidence.pinnedNetworks?.get(candidate.address);
    const found = pin ? (inspectionOn(evidence.inspections, candidate.address, pin) ?? null) : decideCandidate(candidate.address, evidence.inspections);
    return found && toClassification(found);
  });
  const watchable = decisions.find((d) => d !== null && WATCHABLE.has(d.kind));
  if (watchable) return watchable;
  if (decisions.some((d) => d === null)) return null;
  return decisions[0]!;
}

/** For a null classification: devnet_unreachable when a candidate is empty on mainnet with no devnet answer. */
export function undecidedReason(evidence: OnboardEvidence): UndecidedReason {
  const devnetMissing = evidence.candidates.some(({ address }) => {
    if (evidence.own?.has(address) || evidence.pinnedNetworks?.has(address)) return false;
    const mainnet = inspectionOn(evidence.inspections, address, "mainnet");
    return mainnet?.kind === "empty_account" && !inspectionOn(evidence.inspections, address, "devnet");
  });
  return devnetMissing ? "devnet_unreachable" : "unreachable";
}

function decideCandidate(address: string, inspections: AccountInspection[]): AccountInspection | null {
  const mainnet = inspectionOn(inspections, address, "mainnet");
  if (!mainnet) return null;
  if (mainnet.kind !== "empty_account") return mainnet;
  // "Nothing on either network" needs devnet's answer too.
  const devnet = inspectionOn(inspections, address, "devnet");
  if (!devnet) return null;
  // Empty on both: report mainnet's answer, so nothing claims the address is on devnet.
  return devnet.kind === "empty_account" ? mainnet : devnet;
}

function inspectionOn(inspections: AccountInspection[], address: string, network: string): AccountInspection | undefined {
  return inspections.find((i) => i.address === address && i.network === network);
}

function toClassification(inspection: AccountInspection): Classification {
  return {
    kind: inspection.kind,
    address: inspection.address,
    network: inspection.network,
    ...(inspection.multisig ? { vaultAddress: inspection.multisig.vaultAddress } : {}),
  };
}
