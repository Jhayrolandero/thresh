import { inspectSolanaAccount } from "../data/solana/inspect-account";
import { squadsActivity } from "../data/solana/squads-activity";
import type { SolanaRpc } from "../data/solana/solana-rpc";
import type { SolanaNetwork, SquadsMultisigInfo } from "../domain/solana-account";

/** "Squads · 2 of 3": approvals needed out of the members who can vote (a proposer-only member is not counted). */
export type SquadsBadge = { threshold: number; of: number };

export type TreasuryStatus = {
  /** Unix milliseconds: when the treasury was last read. */
  checkedAt: number;
  /** Set only when the address is shown to be a Squads vault or multisig. */
  squads: SquadsBadge | null;
};

export type StatusDeps = {
  solana: Pick<SolanaRpc, "getAccountInfo" | "getSignaturesForAddress" | "getTransaction">;
  now: () => number;
};

const toBadge = (multisig: SquadsMultisigInfo): SquadsBadge => ({
  threshold: multisig.threshold,
  of: multisig.voterCount ?? multisig.memberCount,
});

/**
 * Is this address a Squads treasury, and what is its threshold? Same checks as
 * onboarding: a multisig is read directly; a plain account is looked for as a
 * vault in its recent Squads transactions, and the multisig found is read.
 * Anything we cannot prove (or a failed read) gives no badge, never a guess.
 */
export async function getTreasuryStatus(
  deps: StatusDeps,
  { address, network, signal }: { address: string; network: SolanaNetwork; signal?: AbortSignal },
): Promise<TreasuryStatus> {
  return { checkedAt: deps.now(), squads: await findSquads(deps, address, network, signal).catch(() => null) };
}

async function findSquads(
  deps: StatusDeps,
  address: string,
  network: SolanaNetwork,
  signal: AbortSignal | undefined,
): Promise<SquadsBadge | null> {
  const account = await inspectSolanaAccount(deps.solana, network, address, signal);
  if (account.kind === "squads_multisig") return account.multisig ? toBadge(account.multisig) : null;
  if (account.kind !== "wallet") return null;

  const activity = await squadsActivity(deps.solana, network, address, { signal });
  if (activity.verdict !== "vault" || !activity.vaultOf) return null;
  const multisig = await inspectSolanaAccount(deps.solana, network, activity.vaultOf.multisig, signal);
  return multisig.kind === "squads_multisig" && multisig.multisig ? toBadge(multisig.multisig) : null;
}
