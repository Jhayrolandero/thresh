import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { SwapQuoter } from "../data/jupiter-client";
import type { DraftStore, StoredDraft } from "../data/squad-draft-repository";
import type { DraftPlan, Simulation, SquadsReader } from "../data/squads-chain";
import type { BrokenRuleInput } from "../domain/broken-rule";
import { isSwapMemo } from "../domain/draft-memo";
import type { HoldingsView } from "../domain/swap-plan";
import { votersOf } from "../domain/vote-rights";
import { draftLink, isOpen, squadsProposalUrl, type DraftOutcome, type ProposalState, type VoteDraft } from "../domain/vote-draft";
import { CREATE_HEADROOM_BYTES, MAINNET_ONLY_LINE, pickFeePayer, toVoteSuggestion, type SuggestionDetails } from "../domain/vote-suggestion";
import { fitsMemberCreate } from "../data/squads-chain";
import { planMainnetVote, type PlannedVote, type RouteFit } from "./swap-vote";

/** The treasury a vote is suggested for: its id, network, watched address (a vault) and the Squads multisig that owns it. */
export type DraftTreasury = { id: string; network: SolanaNetwork; address: string; multisig: string | null };

/** What a suggestion needs. No Thresh key and no proposer: Thresh never creates a proposal on chain, a member does with their own wallet. */
export type DraftDeps = {
  /** Reads the treasury's own network. */
  reader: SquadsReader;
  store: DraftStore;
  /** Jupiter quotes for the swap inside the vault (mainnet); null where there are none. */
  jupiter?: SwapQuoter | null;
  /** Simulates a vote's vault message as members would execute it, with a given fee payer (a funded member of the Squad, never Thresh). */
  simulateVaultAs?: (plan: DraftPlan, feePayer: string) => Promise<Simulation>;
  now?: () => number;
  /** Thresh's own address on this network (it signs nothing any more): only to recognise old drafts it created before this change. Null when none is configured. */
  legacyProposer?: string | null;
};

/** What settling a pending row needs: chain, storage, the clock, and Thresh's old proposer address (identity only, to recognise its own old drafts). */
export type SettleDeps = Pick<DraftDeps, "reader" | "store" | "now" | "legacyProposer">;

export type Availability = { available: true; threshold: number; voters: number; transactionIndex: number } | { available: false; reason: string };

/** Suggestions are for a Squads' main vault (vault 0), the treasury's own. */
const VAULT_INDEX = 0;
/**
 * A member's create not seen on chain this long after its build expired never will be (its blockhash is gone), so the
 * row is the rule's suggestion again.
 */
export const PENDING_EXPIRY_MS = 150_000;

const NOT_SQUADS_LINE = "Thresh drafts votes only for a Squads vault, and this treasury is not one.";
const NOT_MAIN_VAULT_LINE = "Thresh drafts votes only for a Squads' main vault (vault 0), and this treasury is another address.";
const NO_MULTISIG_LINE = "No Squads v4 multisig was found on mainnet for this treasury.";
export const IN_FLIGHT_LINE = "A vote for this rule is being drafted right now. Check again in a minute.";

/**
 * Whether Thresh may suggest a vote on this treasury: mainnet only, a Squads multisig whose vault 0 is the watched
 * treasury, read on chain now. Thresh's own key plays no part: it creates nothing.
 */
type Squad = { ok: true; state: NonNullable<Awaited<ReturnType<SquadsReader["readMultisig"]>>> } | { ok: false; reason: string };

async function readSquad(deps: Pick<DraftDeps, "reader">, treasury: DraftTreasury): Promise<Squad> {
  if (treasury.network !== "mainnet") return { ok: false, reason: MAINNET_ONLY_LINE };
  if (!treasury.multisig) return { ok: false, reason: NOT_SQUADS_LINE };
  // The vote acts on vault 0: only suggest when that is the treasury being watched.
  if (deriveSquadsVault(treasury.multisig, VAULT_INDEX) !== treasury.address) return { ok: false, reason: NOT_MAIN_VAULT_LINE };
  const state = await deps.reader.readMultisig(treasury.multisig);
  return state ? { ok: true, state } : { ok: false, reason: NO_MULTISIG_LINE };
}

export async function checkDraftAvailability(deps: Pick<DraftDeps, "reader">, treasury: DraftTreasury): Promise<Availability> {
  const squad = await readSquad(deps, treasury);
  return squad.ok ? { available: true, threshold: squad.state.threshold, voters: votersOf(squad.state.members), transactionIndex: squad.state.transactionIndex } : { available: false, reason: squad.reason };
}

/** A member's create must fit one transaction with room for the wallet's own instructions, never a buffer. */
export const MEMBER_ROUTE_FIT: RouteFit = { fits: (plan) => fitsMemberCreate(plan, CREATE_HEADROOM_BYTES), buffer: false };

const NO_SUGGESTION_SWAP = (why: string) => `Thresh found no swap to suggest: ${why}`;

/**
 * Suggests a vote for a broken rule (brief, 2026-12-06): nothing goes on chain and no Thresh key is used, ever. The
 * suggestion is saved as a row and a member with Propose permission creates the real Squads proposal with their own
 * wallet (they pay the rent and the fee). Every draft entry point (the card's "Make a fresh one", the Rules tab, the
 * chat, Telegram and the watch's automatic draft) comes here. Mainnet only: elsewhere it refuses.
 * The swap is planned and simulated from the vault (the simulated fee paid by the Squad's member with the most SOL),
 * and it must fit a member's one create transaction with headroom. One open suggestion per rule: while it is open (its
 * rule still broken: the watch closes it once the rule reads not broken) it is returned unchanged as already_open, as
 * is a proposal a member created from it while that is still open. A memo-only plan stays refused.
 */
export async function suggestVote(deps: DraftDeps, treasury: DraftTreasury, rule: BrokenRuleInput, holdings: HoldingsView | null = null): Promise<DraftOutcome> {
  const squad = await readSquad(deps, treasury);
  if (!squad.ok) return { status: "refused", reason: squad.reason };
  const { state } = squad;
  if (!rule.ruleId) return { status: "refused", reason: "Thresh can only suggest a vote for a rule." };
  const ruleId = rule.ruleId;
  const multisig = treasury.multisig as string;
  const refuse = (reason: string): DraftOutcome => ({ status: "refused", reason });

  // A member's create still in flight, or a proposal created from a suggestion that is still open.
  if (await pendingBlocks(deps, treasury.id, ruleId)) return refuse(IN_FLIGHT_LINE);
  const previous = await deps.store.latestSubmittedForRule(treasury.id, ruleId);
  if (previous) {
    const proposal = await deps.reader.readProposal(previous.multisig, previous.transactionIndex);
    if (proposal && isOpen(proposal.status)) {
      const memo = await deps.reader.vaultMemo(previous.multisig, previous.transactionIndex).catch(() => null);
      return { status: "already_open", draft: fromStored(previous, { threshold: state.threshold, voters: votersOf(state.members), proposal, network: treasury.network, vault: treasury.address, memo }) };
    }
  }
  const open = await deps.store.openSuggestionForRule(treasury.id, ruleId);
  if (open) return { status: "already_open", suggestion: toVoteSuggestion(open, treasury) };

  if (!deps.jupiter) return refuse(NO_SUGGESTION_SWAP("this server can't reach Jupiter."));
  const balances = await Promise.all(state.members.map(async (m) => ({ key: m.key, lamports: await deps.reader.lamports(m.key) })));
  const feePayer = pickFeePayer(balances);
  const simulateAs = deps.simulateVaultAs;
  const planned = await planMainnetVote(
    {
      jupiter: deps.jupiter,
      reader: deps.reader,
      simulateVault: feePayer && simulateAs ? (plan) => simulateAs(plan, feePayer) : undefined,
      now: deps.now ?? Date.now,
    },
    { multisig, vault: deriveSquadsVault(multisig, VAULT_INDEX), vaultIndex: VAULT_INDEX, rule, holdings },
    MEMBER_ROUTE_FIT,
  );
  if (!planned.trade || !planned.swap) return refuse(NO_SUGGESTION_SWAP(planned.noSwap ?? "no route was found."));

  const row = await deps.store.suggest({ treasuryId: treasury.id, ruleId, multisig, suggestion: suggestionDetails(rule, planned) });
  if (row) return { status: "suggested", suggestion: toVoteSuggestion(row, treasury) };
  // Another request saved one first: that one is the rule's suggestion.
  const first = await deps.store.openSuggestionForRule(treasury.id, ruleId);
  return first ? { status: "already_open", suggestion: toVoteSuggestion(first, treasury) } : refuse(IN_FLIGHT_LINE);
}

function suggestionDetails(rule: BrokenRuleInput, planned: PlannedVote): SuggestionDetails {
  const trade = planned.trade as NonNullable<PlannedVote["trade"]>;
  const side = (s: typeof trade.sell) => ({ mint: s.mint, symbol: s.symbol, decimals: s.decimals, amountRaw: s.amountRaw.toString() });
  return { ruleText: rule.ruleText, now: rule.now, sell: side(trade.sell), buy: side(trade.buy), memo: planned.plan.memo, quotedAt: planned.swap?.quotedAt ?? 0 };
}

export type PendingOutcome = "landed" | "failed" | "in_flight" | "superseded";

/**
 * A pending row's outcome, from chain: "landed" when a member's create is on chain (marked submitted); "failed" when
 * it never landed and can't any more; otherwise still "in_flight". A member's create is settled by its own signature
 * (settleMemberCreate). A row with no member is an old draft Thresh's wallet created before this change; it is settled
 * from chain too: the proposal at its index, created by Thresh's address, means it landed (marked submitted, so the
 * rule stays covered and no duplicate is suggested); the index taken by someone else, or nothing landed and the send
 * has expired, marks it failed. With no Thresh address known a proposal at the index can't be attributed: it stays
 * in flight rather than be guessed. A chain read that fails throws: nothing is written on a guess. "superseded": a
 * member's attempt that was settled, or replaced by a later attempt, meanwhile (nothing written).
 */
export async function settlePending(deps: SettleDeps, pending: StoredDraft): Promise<PendingOutcome> {
  if (pending.createdBy) return settleMemberCreate(deps, pending);
  const proposal = await deps.reader.readProposal(pending.multisig, pending.transactionIndex);
  if (proposal) {
    const proposer = deps.legacyProposer ?? null;
    if (proposer === null) return "in_flight";
    if ((await deps.reader.transactionCreator(pending.multisig, pending.transactionIndex)) === proposer) {
      await deps.store.markSubmitted(pending.id);
      return "landed";
    }
    await deps.store.markFailed(pending.id);
    return "failed";
  }
  const now = deps.now ?? Date.now;
  if (now() - pending.createdAt.getTime() > PENDING_EXPIRY_MS) {
    await deps.store.markFailed(pending.id);
    return "failed";
  }
  return "in_flight";
}

/**
 * A member's create is recorded only when the exact transaction the member signed (its signature, saved before it was
 * sent) is confirmed successful: whatever else sits at the reserved index (another proposal, even one the same member
 * made elsewhere) is never recorded as this suggestion. Its failure on chain, or no landing once its blockhash can no
 * longer land (signed over the prepared build's blockhash, so timed from that build's expiry), makes the row the
 * rule's suggestion again.
 */
async function settleMemberCreate(deps: SettleDeps, pending: StoredDraft): Promise<PendingOutcome> {
  const signature = pending.signature;
  // A row claimed without a signature can't be settled by one; claims always carry it (CreateClaim).
  if (!signature) return "in_flight";
  const status = await deps.reader.signatureStatus(signature);
  // Every write names this attempt's signature, so a late settle never touches a later attempt on the same row.
  if (status === "ok") return (await deps.store.markCreateSubmitted(pending.id, signature)) === "applied" ? "landed" : "superseded";
  const now = deps.now ?? Date.now;
  const since = pending.prepared?.expiresAt ?? pending.createdAt.getTime();
  if (status === "failed" || now() - since > PENDING_EXPIRY_MS) return (await deps.store.backToSuggested(pending.id, signature)) === "applied" ? "failed" : "superseded";
  return "in_flight";
}


/**
 * Whether the rule's pending row (if any) still blocks another vote once settled from chain. A superseded settle means
 * the row moved on meanwhile: it blocks only if it is pending again (a later attempt, in flight).
 */
async function pendingBlocks(deps: SettleDeps, treasuryId: string, ruleId: string): Promise<boolean> {
  const pending = await deps.store.pendingForRule(treasuryId, ruleId);
  if (!pending) return false;
  const outcome = await settlePending(deps, pending);
  if (outcome === "superseded") return (await deps.store.pendingForRule(treasuryId, ruleId)) !== null;
  return outcome === "in_flight";
}

export type StoredContext = { threshold: number; voters: number; proposal: ProposalState; network: SolanaNetwork; vault: string; memo: string | null };

/**
 * A stored draft as the app shows it. Only its address is stored: what it
 * does is on chain, so the memo is read back from the vault transaction (it
 * names the swap and its quote time on mainnet).
 */
export function fromStored(row: StoredDraft, { threshold, voters, proposal, network, vault, memo }: StoredContext): VoteDraft {
  return {
    draftId: row.id,
    ruleId: row.ruleId,
    network,
    multisig: row.multisig,
    transactionIndex: row.transactionIndex,
    proposalPda: row.proposalPda,
    signature: row.signature,
    explorerUrl: draftLink(row.signature, row.proposalPda, network),
    squadsUrl: squadsProposalUrl(network, vault),
    threshold,
    voters,
    proposal,
    transfer: null,
    swap: null,
    action: network === "mainnet" && memo ? (isSwapMemo(memo) ? "swap" : "memo") : null,
    memo,
  };
}
