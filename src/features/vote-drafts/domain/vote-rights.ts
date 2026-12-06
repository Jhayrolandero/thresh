import { swapFromMemo } from "./draft-memo";
import { formatSol } from "./draft-size";
import type { ProposalStatus } from "./vote-draft";

/**
 * What a member can do to a Squads vote from Thresh: approve or reject it, execute it once it passed, or cancel
 * it once it passed but can't run (a swap whose frozen route went stale). Squads needs a threshold of cancels.
 */
export const VOTE_ACTIONS = ["approve", "reject", "execute", "cancel"] as const;
export type VoteAction = (typeof VOTE_ACTIONS)[number];

/** Squads v4 permission bits (state/multisig.rs): Vote 2, Execute 4. */
const VOTE = 2;
const EXECUTE = 4;

export type VoteMember = { key: string; permissions: number };

/** Members with Vote permission (bit 2): the vote card draws one bar for each of them. */
export function votersOf(members: readonly VoteMember[]): number {
  return members.filter((m) => (m.permissions & VOTE) !== 0).length;
}

/** A proposal as the vote panel reads it from chain: who voted, not only how many. */
export type ProposalVotes = { status: ProposalStatus; approvedBy: string[]; rejectedBy: string[]; cancelledBy: string[] };

export type VoteContext = {
  /** The logged-in wallet; null when nobody is logged in. */
  wallet: string | null;
  members: readonly VoteMember[];
  threshold: number;
  transactionIndex: number;
  /** Transactions at or below this index were made before a config change: Squads no longer takes votes on them. */
  staleTransactionIndex: number;
  /** null when the proposal account is not on chain. */
  proposal: ProposalVotes | null;
};

export type ActionRight = { allowed: true } | { allowed: false; reason: string };
export type VoteRights = Record<VoteAction, ActionRight>;

export const LOGGED_OUT_LINE = "Log in with a member wallet to vote";
export const NOT_MEMBER_LINE = "This wallet isn't a member of this Squad, so it can't vote on it.";
export const NO_VOTE_PERMISSION_LINE = "This wallet is a member without Vote permission, so it can't approve, reject or cancel.";
export const NO_EXECUTE_PERMISSION_LINE = "This wallet is a member without Execute permission, so it can't execute.";
export const NO_PROPOSAL_LINE = "The proposal isn't on chain, so there is nothing to vote on.";
export const STALE_LINE = "The Squad's settings changed after this vote was made, so Squads no longer takes votes on it.";

const no = (reason: string): ActionRight => ({ allowed: false, reason });
const YES: ActionRight = { allowed: true };

/**
 * What the logged-in wallet may do to this vote, each with the reason when
 * it can't: it must be a member with Vote (approve, reject, cancel) or
 * Execute (execute) permission, read on chain; approve and reject only while
 * the proposal is Active, each once; execute and cancel only once it is
 * Approved (the threshold is met), cancel once per member. Squads checks all
 * of this again on chain. Pure.
 */
export function voteRights(ctx: VoteContext): VoteRights {
  if (!ctx.wallet) return all(no(`${LOGGED_OUT_LINE}.`));
  const member = ctx.members.find((m) => m.key === ctx.wallet);
  if (!member) return all(no(NOT_MEMBER_LINE));
  const { proposal } = ctx;
  if (!proposal) return all(no(NO_PROPOSAL_LINE));
  const canVote = (member.permissions & VOTE) !== 0;
  const voting = votingRight(ctx, proposal);
  return {
    approve: !canVote ? no(NO_VOTE_PERMISSION_LINE) : proposal.approvedBy.includes(member.key) ? no("You already approved.") : voting,
    reject: !canVote ? no(NO_VOTE_PERMISSION_LINE) : proposal.rejectedBy.includes(member.key) ? no("You already rejected.") : voting,
    execute: (member.permissions & EXECUTE) === 0 ? no(NO_EXECUTE_PERMISSION_LINE) : executeRight(ctx, proposal),
    cancel: !canVote ? no(NO_VOTE_PERMISSION_LINE) : cancelRight(member.key, proposal),
  };
}

/** Squads v4 proposal_cancel: only an Approved proposal, once per member (a stale proposal can be cancelled too). */
function cancelRight(member: string, proposal: ProposalVotes): ActionRight {
  if (proposal.status === "Approved") return proposal.cancelledBy.includes(member) ? no("You already cancelled this proposal.") : YES;
  if (proposal.status === "Cancelled") return no("This proposal was already cancelled.");
  if (proposal.status === "Executed") return no("This vote was already executed, so it can't be cancelled.");
  return no(`Only an approved proposal can be cancelled (it is ${proposal.status}).`);
}

/** "1 of 2 cancelled": cancel votes so far against the threshold; null while nobody has cancelled. */
export function cancelProgressLine(proposal: ProposalVotes | null, threshold: number | null): string | null {
  if (!proposal || (proposal.cancelledBy.length === 0 && proposal.status !== "Cancelled")) return null;
  return `${proposal.cancelledBy.length} of ${threshold ?? "?"} cancelled`;
}

/** Disabled actions grouped by their reason, so one reason shows once ("Approve, Reject: ..."). */
export function groupReasons(rights: VoteRights): { actions: VoteAction[]; reason: string }[] {
  const groups = new Map<string, VoteAction[]>();
  for (const action of VOTE_ACTIONS) {
    const right = rights[action];
    if (!right.allowed) groups.set(right.reason, [...(groups.get(right.reason) ?? []), action]);
  }
  return [...groups].map(([reason, actions]) => ({ actions, reason }));
}

function votingRight(ctx: VoteContext, proposal: ProposalVotes): ActionRight {
  if (proposal.status !== "Active") return no(`Voting is closed: the proposal is ${proposal.status}.`);
  if (ctx.transactionIndex <= ctx.staleTransactionIndex) return no(STALE_LINE);
  return YES;
}

function executeRight(ctx: VoteContext, proposal: ProposalVotes): ActionRight {
  if (proposal.status === "Approved") return YES;
  if (proposal.status === "Active") return no(`It can be executed once ${ctx.threshold === 1 ? "1 member approves" : `${ctx.threshold} members approve`} (${proposal.approvedBy.length} so far).`);
  if (proposal.status === "Executed") return no("This vote was already executed.");
  return no(`It can't be executed: the proposal is ${proposal.status}.`);
}

/** Every action refused for one reason (nobody to vote, no proposal, no Squad). */
export const refuseAll = (reason: string): VoteRights => all(no(reason));
const all = (right: ActionRight): VoteRights => ({ approve: right, reject: right, execute: right, cancel: right });

/** What executing the vault transaction does, in words, from what is on chain: its transfers out and its memo. */
export type VaultEffect = {
  /** SOL transfers the vault makes (devnet stand-in votes). */
  transfers: { lamports: number; to: string }[];
  /** The memo Thresh wrote; null when there is none. */
  memo: string | null;
  /** Instructions other than transfers and the memo (a swap's setup, swap and cleanup). */
  otherInstructions: number;
};

/** One line saying what executing the vote does: the swap (from its memo), the SOL it sends, or nothing but the memo. */
export function describeEffect(effect: VaultEffect | null, shorten: (address: string) => string): string {
  if (!effect) return "The vault transaction couldn't be read.";
  const swap = swapFromMemo(effect.memo);
  if (swap) return `Swap inside the vault: sell ${swap.sell} for ~${swap.receive} (Jupiter quote ${swap.quotedAt})`;
  if (effect.transfers.length > 0) {
    return effect.transfers.map((t) => `Send ${formatSol(t.lamports)} out of the vault to ${shorten(t.to)}`).join("; ");
  }
  if (effect.otherInstructions === 0) return "Memo-only vote: executing it moves nothing";
  return "Vault transaction (see the memo)";
}
