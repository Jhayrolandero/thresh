import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** Squads v4 permission bits (state/multisig.rs): Initiate 1, Vote 2, Execute 4. */
const INITIATE = 1;
const VOTE = 2;
const EXECUTE = 4;

export type Member = { key: string; permissions: number };

/** Why Thresh's key may not propose: not a member, a member without Propose, or a key that can vote or execute. */
export type ProposerRefusal = "not_member" | "no_propose" | "can_vote";

export type ProposerCheck = { ok: true } | { ok: false; reason: string; code: ProposerRefusal };

/** The menu's line where Thresh can't propose (brief, 2026-12-04). */
export const CANNOT_PROPOSE_LINE = "Thresh can only draft votes on a Squads where it's a member with Propose permission";
export const MAINNET_READ_ONLY_LINE = "mainnet: read-only";
/** This server holds no proposer key for the network (THRESH_PROPOSER_SECRET / THRESH_MAINNET_PROPOSER_SECRET). */
export const NO_KEY_LINE = "Thresh's proposer key isn't set up on this server, so it can't draft votes.";

/** The refusal for drafting a vote on a network this server has no key for. Mainnet keeps its "mainnet: read-only" prefix. */
export function noKeyReason(network: SolanaNetwork): string {
  return network === "mainnet" ? `${MAINNET_READ_ONLY_LINE}. ${NO_KEY_LINE}` : NO_KEY_LINE;
}

/**
 * Thresh may draft only as a member that can propose and nothing more: with
 * Initiate, and without Vote or Execute, so it can never approve or execute
 * what it drafts. Anything else is refused with the reason.
 */
export function checkProposer(members: readonly Member[], proposer: string): ProposerCheck {
  const member = members.find((m) => m.key === proposer);
  if (!member) return { ok: false, code: "not_member", reason: `${CANNOT_PROPOSE_LINE}: Thresh is not a member of this Squads.` };
  if (!canInitiate(member.permissions)) return { ok: false, code: "no_propose", reason: `${CANNOT_PROPOSE_LINE}: Thresh is a member without Propose permission.` };
  if (member.permissions & (VOTE | EXECUTE)) {
    return { ok: false, code: "can_vote", reason: "Thresh's key can vote or execute on this Squads. It drafts only where it can propose and nothing more, so it won't draft here." };
  }
  return { ok: true };
}

/** Whether these Squads permission bits include Propose (Initiate): who may create a vault transaction and its proposal. */
export const canInitiate = (permissions: number) => (permissions & INITIATE) !== 0;
