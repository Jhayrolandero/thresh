import type { AddressCandidate } from "@/features/treasury/domain/address-candidates";
import type { HoldingsSummary } from "@/features/treasury/domain/holding";
import type { AccountInspection, SquadsActivity } from "@/features/treasury/domain/solana-account";
import { shortenAddress } from "@/features/treasury/domain/solana-address";

import type { OnboardToolName } from "./onboarding";

/** Row labels in plain words (HFOnboard style). */
export const STEP_LABELS: Record<OnboardToolName, string> = {
  extract_candidates: "Looking for an address",
  inspect_solana_account: "Reading the account",
  squads_activity: "Checking for Squads activity",
  get_holdings: "Reading the balances",
  find_my_squads: "Reading your wallet",
};

const LAMPORTS_PER_SOL = 1_000_000_000;
const sol = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 });
const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

export function describeCandidates(candidates: AddressCandidate[]): string {
  if (candidates.length === 0) return "no address found";
  const fromLink = candidates.some((c) => c.source === "squads_link") ? " (Squads link)" : "";
  if (candidates.length === 1) return `${shortenAddress(candidates[0].address)}${fromLink}`;
  return `${candidates.length} addresses${fromLink}`;
}

export function describeInspection(inspection: AccountInspection): string {
  switch (inspection.kind) {
    case "wallet":
      return `wallet · ${sol.format(inspection.lamports / LAMPORTS_PER_SOL)} SOL`;
    case "squads_multisig": {
      const m = inspection.multisig;
      if (!m) return "Squads multisig";
      const of = m.voterCount ?? m.memberCount;
      return `Squads multisig · ${m.threshold} of ${of}`;
    }
    case "token_mint":
      return "token mint";
    case "program":
      return "program";
    case "other_account":
      return "program-owned account";
    case "empty_account":
      return "no account here";
  }
}

export function describeActivity(activity: SquadsActivity): string {
  switch (activity.verdict) {
    case "vault":
      return `Squads vault of ${shortenAddress(activity.vaultOf!.multisig)}`;
    case "member":
      return "signs Squads votes: a member, not a vault";
    case "none":
      return activity.signaturesChecked === 0
        ? "no transactions yet"
        : `no Squads transactions in the last ${activity.signaturesChecked}`;
    case "unknown":
      // Say how far the check got: a partial read proves nothing either way.
      return activity.transactionsRead === 0
        ? "couldn't read its transactions"
        : `checked ${activity.transactionsRead} of ${activity.signaturesChecked}, couldn't read the rest`;
  }
}

export function describeHoldings(summary: HoldingsSummary): string {
  const coins = `${summary.holdingCount} ${summary.holdingCount === 1 ? "coin" : "coins"}`;
  return `${coins} · ${usd.format(summary.totalValueUsd)}`;
}

export type FailureReason = "rate_limited" | "timed_out" | "failed";

/** Failure text for a row: generic on purpose (errors may not be shown raw). */
export function describeFailure(tool: OnboardToolName, reason: FailureReason): string {
  if (reason === "rate_limited") return "rate limited, try again";
  if (reason === "timed_out") return "ran out of time";
  return tool === "get_holdings" ? "CoinGecko didn't answer" : "Solana didn't answer";
}

/** The wallet row of a find_my_squads turn: "member of 3 Squads". */
export function describeMemberSquads(count: number, complete: boolean): string {
  const found = `member of ${count} ${count === 1 ? "Squad" : "Squads"}`;
  return complete ? found : `${found} · some reads failed`;
}
