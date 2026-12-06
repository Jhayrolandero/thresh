import { deriveSquadsProposal, deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { DraftTransactionError } from "../data/draft-errors";
import type { SwapQuoter } from "../data/jupiter-client";
import type { DraftStore, StoredDraft } from "../data/squad-draft-repository";
import type { DraftPlan, DraftSender, Simulation, SquadsReader } from "../data/squads-chain";
import type { BrokenRuleInput } from "../domain/broken-rule";
import { draftMemo, isSwapMemo } from "../domain/draft-memo";
import { LAMPORTS_PER_SOL, formatSol, sizeDraft } from "../domain/draft-size";
import { CANNOT_PROPOSE_LINE, MAINNET_READ_ONLY_LINE, NO_KEY_LINE, checkProposer } from "../domain/proposer-permission";
import type { HoldingsView } from "../domain/swap-plan";
import { votersOf } from "../domain/vote-rights";
import { draftLink, isOpen, squadsProposalUrl, type DraftOutcome, type ProposalState, type VoteDraft } from "../domain/vote-draft";
import { CREATE_HEADROOM_BYTES, pickFeePayer, suggestsInstead, toVoteSuggestion, type DraftRefusalCode, type SuggestionDetails } from "../domain/vote-suggestion";
import { fitsMemberCreate } from "../data/squads-chain";
import { planMainnetVote, type PlannedVote, type RouteFit } from "./swap-vote";

/** The treasury a vote is drafted for: its id, network, watched address (a vault) and the Squads multisig that owns it. */
export type DraftTreasury = { id: string; network: SolanaNetwork; address: string; multisig: string | null };

export type DraftDeps = {
  /** Reads the treasury's own network. */
  reader: SquadsReader;
  /** The proposer for the treasury's network; null when no key for it is configured on this server. */
  sender: DraftSender | null;
  store: DraftStore;
  /** Where the stand-in transfer goes (devnet). */
  destination: string;
  /** Jupiter quotes for the swap inside the vault (mainnet); null on devnet. */
  jupiter?: SwapQuoter | null;
  /** Simulates a vote's vault message as members would execute it (mainnet): a route that fails is not used. */
  simulateVault?: (plan: DraftPlan) => Promise<Simulation>;
  /** The same simulation with a given fee payer (a suggestion's: a funded member of the Squad, never Thresh). */
  simulateVaultAs?: (plan: DraftPlan, feePayer: string) => Promise<Simulation>;
  /** Reports a draft that landed on chain but whose row could not be marked submitted (it stays pending until settled). */
  onStoreFailure?: (draft: VoteDraft) => void;
  now?: () => number;
};

export type Availability = { available: true; threshold: number; voters: number; transactionIndex: number } | { available: false; reason: string; code: DraftRefusalCode };

/** Drafts only ever go to vault 0, the treasury's main vault. */
const VAULT_INDEX = 0;
/**
 * A pending draft not found on chain after this long never will be: its
 * blockhash (about 150 slots, a minute or so) has expired, so it is marked
 * failed and the rule is free again.
 */
export const PENDING_EXPIRY_MS = 150_000;
/** Thresh pays proposal rent and fees on mainnet: it refuses under this balance (brief, 2026-12-04). */
export const MIN_MAINNET_PROPOSER_LAMPORTS = LAMPORTS_PER_SOL / 100;

const NOT_MAIN_VAULT_LINE = "Thresh drafts votes only for a Squads' main vault (vault 0), and this treasury is another address.";
const NO_SOL_LINE = "The vault has no SOL to move, so there is nothing to draft.";
const NO_QUOTER_LINE = "Thresh can't reach Jupiter from this server, so it can't draft a mainnet vote.";
export const IN_FLIGHT_LINE = "A vote for this rule is being drafted right now. Check again in a minute.";

/**
 * Whether Thresh may draft a vote on this treasury: a Squads multisig on
 * either network, and Thresh (that network's key) a member of it that can
 * propose and nothing more, read on chain now from the multisig account. On
 * mainnet a refusal keeps saying "mainnet: read-only", with the reason.
 */
export async function checkDraftAvailability(deps: Pick<DraftDeps, "reader" | "sender">, treasury: DraftTreasury): Promise<Availability> {
  const result = await checkSquad(deps, treasury);
  if (result.available || treasury.network !== "mainnet") return result;
  return { ...result, reason: `${MAINNET_READ_ONLY_LINE}. ${result.reason}` };
}

async function checkSquad(deps: Pick<DraftDeps, "reader" | "sender">, treasury: DraftTreasury): Promise<Availability> {
  if (!treasury.multisig) return { available: false, code: "other", reason: `${CANNOT_PROPOSE_LINE}: this treasury is not a Squads vault.` };
  // The vote acts on vault 0: only draft when that is the treasury being watched.
  if (deriveSquadsVault(treasury.multisig, VAULT_INDEX) !== treasury.address) return { available: false, code: "other", reason: NOT_MAIN_VAULT_LINE };
  if (!deps.sender) return { available: false, code: "no_key", reason: NO_KEY_LINE };
  const state = await deps.reader.readMultisig(treasury.multisig);
  if (!state) return { available: false, code: "other", reason: `${CANNOT_PROPOSE_LINE}: no Squads v4 multisig was found on ${treasury.network}.` };
  const proposer = checkProposer(state.members, deps.sender.proposer);
  if (!proposer.ok) return { available: false, code: proposer.code, reason: proposer.reason };
  return { available: true, threshold: state.threshold, voters: votersOf(state.members), transactionIndex: state.transactionIndex };
}

type Ready = { ok: true; availability: Extract<Availability, { available: true }>; multisig: string; sender: DraftSender } | { ok: false; reason: string; code: DraftRefusalCode };

/** Availability, then (mainnet) the proposer's balance: it pays the rent and fees. */
async function ready(deps: DraftDeps, treasury: DraftTreasury): Promise<Ready> {
  const availability = await checkDraftAvailability(deps, treasury);
  if (!availability.available) return { ok: false, reason: availability.reason, code: availability.code };
  const sender = deps.sender as DraftSender;
  if (treasury.network === "mainnet") {
    const lamports = await deps.reader.lamports(sender.proposer);
    if (lamports < MIN_MAINNET_PROPOSER_LAMPORTS) {
      return {
        ok: false,
        code: "low_balance",
        reason: `Thresh's mainnet key holds ${formatSol(lamports)}, under the ${formatSol(MIN_MAINNET_PROPOSER_LAMPORTS)} it needs for proposal rent and fees. Top it up to draft votes.`,
      };
    }
  }
  return { ok: true, availability, multisig: treasury.multisig as string, sender };
}

type Built = { ok: true; plan: DraftPlan; details: Pick<VoteDraft, "transfer" | "swap" | "action" | "memo"> } | { ok: false; reason: string };

/** What the vote does: on devnet the stand-in SOL transfer, on mainnet a swap inside the vault (or memo-only). */
async function buildPlan(deps: DraftDeps, treasury: DraftTreasury, multisig: string, transactionIndex: number, rule: BrokenRuleInput, holdings: HoldingsView | null): Promise<Built> {
  const vault = deriveSquadsVault(multisig, VAULT_INDEX);
  if (treasury.network === "devnet") {
    const size = sizeDraft(rule.shareCap, await deps.reader.lamports(vault));
    if (size.lamports <= 0) return { ok: false, reason: NO_SOL_LINE };
    const memo = draftMemo(rule.ruleText, rule.now);
    const plan: DraftPlan = { multisig, transactionIndex, vaultIndex: VAULT_INDEX, memo, action: { kind: "transfer", destination: deps.destination, lamports: size.lamports } };
    return { ok: true, plan, details: { transfer: { lamports: size.lamports, destination: deps.destination, basis: size.basis }, swap: null, action: null, memo } };
  }
  if (!deps.jupiter) return { ok: false, reason: NO_QUOTER_LINE };
  const planned = await planMainnetVote({ jupiter: deps.jupiter, reader: deps.reader, simulateVault: deps.simulateVault, now: deps.now ?? Date.now }, { multisig, vault, vaultIndex: VAULT_INDEX, rule, holdings });
  return { ok: true, plan: { ...planned.plan, transactionIndex }, details: { transfer: null, swap: planned.swap, action: planned.action, memo: planned.plan.memo } };
}

export type DraftPreview = { status: "refused"; reason: string } | { status: "ready"; plan: DraftPlan; threshold: number; details: Pick<VoteDraft, "transfer" | "swap" | "action" | "memo"> };

/**
 * The vote draftVote would send now, built but not reserved or sent: the
 * draft-check's dry run simulates it. Reads chain and Jupiter, writes nothing.
 */
export async function previewDraft(deps: DraftDeps, treasury: DraftTreasury, rule: BrokenRuleInput, holdings: HoldingsView | null = null): Promise<DraftPreview> {
  const check = await ready(deps, treasury);
  if (!check.ok) return { status: "refused", reason: check.reason };
  const built = await buildPlan(deps, treasury, check.multisig, check.availability.transactionIndex + 1, rule, holdings);
  if (!built.ok) return { status: "refused", reason: built.reason };
  return { status: "ready", plan: built.plan, threshold: check.availability.threshold, details: built.details };
}

/**
 * Drafts a Squads vote for a broken rule, created with its proposal by the
 * proposer. On devnet: a stand-in SOL transfer out of vault 0, sized from the
 * rule when it can be. On mainnet: a Jupiter swap inside the vault (the
 * rule's own action, else sized from the rule), or memo-only; the money never
 * leaves the Squad. The reason is a Memo. Refuses (with the reason) where
 * Thresh may not propose. Thresh never approves or executes.
 *
 * One vote per rule at a time: a draft is reserved as a pending row (its
 * expected transaction index and proposal) before anything is sent, and the
 * store allows one pending row per rule, so concurrent requests cannot both
 * send. A pending row left by a crash, a lost write or an unconfirmed send is
 * settled from chain before another draft is allowed. While the rule's latest
 * vote is still open on chain, that vote is returned instead.
 */
export async function draftVote(deps: DraftDeps, treasury: DraftTreasury, rule: BrokenRuleInput, holdings: HoldingsView | null = null): Promise<DraftOutcome> {
  const check = await ready(deps, treasury);
  if (!check.ok) return suggestsInstead(check.code, treasury.network) ? suggestVote(deps, treasury, rule, holdings, check.reason) : { status: "refused", reason: check.reason };
  const { availability, multisig, sender } = check;

  if (rule.ruleId) {
    if (await pendingBlocks(deps, sender.proposer, treasury.id, rule.ruleId)) return { status: "refused", reason: IN_FLIGHT_LINE };
    const previous = await deps.store.latestSubmittedForRule(treasury.id, rule.ruleId);
    if (previous) {
      const proposal = await deps.reader.readProposal(previous.multisig, previous.transactionIndex);
      if (proposal && isOpen(proposal.status)) {
        const memo = await deps.reader.vaultMemo(previous.multisig, previous.transactionIndex).catch(() => null);
        return { status: "already_open", draft: fromStored(previous, { threshold: availability.threshold, voters: availability.voters, proposal, network: treasury.network, vault: treasury.address, memo }) };
      }
    }
    // A suggestion made while Thresh couldn't create votes (e.g. before its key was topped up) is still creatable by a
    // member: it counts as the rule's open vote, so two swaps for one rule can't both be made (Level 1).
    const suggested = await deps.store.openSuggestionForRule(treasury.id, rule.ruleId);
    if (suggested) return { status: "already_open", suggestion: toVoteSuggestion(suggested, treasury) };
  }

  const transactionIndex = availability.transactionIndex + 1;
  const built = await buildPlan(deps, treasury, multisig, transactionIndex, rule, holdings);
  if (!built.ok) return { status: "refused", reason: built.reason };

  const proposalPda = deriveSquadsProposal(multisig, transactionIndex);
  const reservation = await deps.store.reserve({ treasuryId: treasury.id, ruleId: rule.ruleId, multisig, transactionIndex, proposalPda });
  if (!reservation) return { status: "refused", reason: IN_FLIGHT_LINE };

  const signature = await sendAndConfirm(deps, sender, reservation, built.plan);

  const draft: VoteDraft = {
    draftId: reservation.id,
    ruleId: rule.ruleId,
    network: treasury.network,
    multisig,
    transactionIndex,
    proposalPda,
    signature,
    explorerUrl: draftLink(signature, proposalPda, treasury.network),
    squadsUrl: squadsProposalUrl(treasury.network, treasury.address),
    threshold: availability.threshold,
    voters: availability.voters,
    proposal: await readBack(deps.reader, multisig, transactionIndex),
    ...built.details,
  };
  try {
    await deps.store.markSubmitted(reservation.id);
  } catch {
    // The row stays pending with its proposal address; the next request settles it from chain.
    deps.onStoreFailure?.(draft);
  }
  return { status: "drafted", draft };
}

/** A member's create (Level 1) must fit one transaction with room for the wallet's own instructions, never a buffer. */
export const MEMBER_ROUTE_FIT: RouteFit = { fits: (plan) => fitsMemberCreate(plan, CREATE_HEADROOM_BYTES), buffer: false };

const NO_SUGGESTION_SWAP = (why: string) => `Thresh found no swap to suggest instead: ${why}`;

/**
 * Level 1 (brief, 2026-12-06): Thresh would draft this vote but can't create it on chain (its key is not a
 * propose-only member, this server has no key for the network, or its key is under the mainnet minimum), so it saves
 * a suggestion instead. Nothing goes on chain and no Thresh key is used; a member with Propose permission creates it.
 * The swap is planned and simulated from the vault as a draft's is (the simulated fee paid by the Squad's member with
 * the most SOL), and it must fit a member's one create transaction with headroom. One open suggestion per rule: while
 * it is open (its rule still broken: the watch closes it once the rule reads not broken) it is returned unchanged as
 * already_open, as is a proposal a member created from it while that is still open. A memo-only plan stays refused.
 */
async function suggestVote(deps: DraftDeps, treasury: DraftTreasury, rule: BrokenRuleInput, holdings: HoldingsView | null, why: string): Promise<DraftOutcome> {
  const refuse = (more?: string): DraftOutcome => ({ status: "refused", reason: more ? `${why} ${more}` : why });
  if (!rule.ruleId || !treasury.multisig) return refuse();
  const ruleId = rule.ruleId;
  const multisig = treasury.multisig;
  const state = await deps.reader.readMultisig(multisig);
  if (!state) return refuse();

  // A member's create still in flight, or a proposal created from a suggestion that is still open.
  if (await pendingBlocks(deps, deps.sender?.proposer ?? null, treasury.id, ruleId)) return { status: "refused", reason: IN_FLIGHT_LINE };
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
  return first ? { status: "already_open", suggestion: toVoteSuggestion(first, treasury) } : { status: "refused", reason: IN_FLIGHT_LINE };
}

function suggestionDetails(rule: BrokenRuleInput, planned: PlannedVote): SuggestionDetails {
  const trade = planned.trade as NonNullable<PlannedVote["trade"]>;
  const side = (s: typeof trade.sell) => ({ mint: s.mint, symbol: s.symbol, decimals: s.decimals, amountRaw: s.amountRaw.toString() });
  return { ruleText: rule.ruleText, now: rule.now, sell: side(trade.sell), buy: side(trade.buy), memo: planned.plan.memo, quotedAt: planned.swap?.quotedAt ?? 0 };
}

/**
 * Sends, records the signature, confirms. A draft refused at send or failed
 * on chain frees the rule (marked failed). Anything uncertain (not confirmed
 * in time, a network error after sending) leaves the row pending, to be
 * settled from chain; the error goes to the caller either way.
 */
async function sendAndConfirm(deps: DraftDeps, sender: DraftSender, reservation: StoredDraft, plan: DraftPlan): Promise<string> {
  const failIfDefinite = async (error: unknown) => {
    if (error instanceof DraftTransactionError && error.outcome === "failed") await deps.store.markFailed(reservation.id).catch(() => {});
    throw error;
  };
  let signature: string;
  try {
    ({ signature } = await sender.send(plan));
  } catch (error) {
    return failIfDefinite(error);
  }
  await deps.store.markSent(reservation.id, signature).catch(() => {});
  try {
    await sender.confirm(signature);
  } catch (error) {
    return failIfDefinite(error);
  }
  return signature;
}

export type PendingOutcome = "landed" | "failed" | "in_flight" | "superseded";

/**
 * A pending draft's outcome, from chain: "landed" when it is on chain (marked submitted); "failed" when it never
 * landed and can't any more; otherwise still "in_flight". A member's create is settled by its own signature
 * (settleMemberCreate). Thresh's draft lands when the proposal at its expected index exists and Thresh created that
 * transaction; it fails when the index went to someone else, or nothing landed and the send has expired (marked failed).
 * A chain read that fails throws: no second draft on a guess. "superseded": a member's attempt that was settled, or
 * replaced by a later attempt, meanwhile (nothing written).
 */
export async function settlePending(deps: Pick<DraftDeps, "reader" | "store" | "now">, proposer: string | null, pending: StoredDraft): Promise<PendingOutcome> {
  if (pending.createdBy) return settleMemberCreate(deps, pending);
  const proposal = await deps.reader.readProposal(pending.multisig, pending.transactionIndex);
  if (proposal) {
    const creator = await deps.reader.transactionCreator(pending.multisig, pending.transactionIndex);
    if (proposer !== null && creator === proposer) {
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
async function settleMemberCreate(deps: Pick<DraftDeps, "reader" | "store" | "now">, pending: StoredDraft): Promise<PendingOutcome> {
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
async function pendingBlocks(deps: Pick<DraftDeps, "reader" | "store" | "now">, proposer: string | null, treasuryId: string, ruleId: string): Promise<boolean> {
  const pending = await deps.store.pendingForRule(treasuryId, ruleId);
  if (!pending) return false;
  const outcome = await settlePending(deps, proposer, pending);
  if (outcome === "superseded") return (await deps.store.pendingForRule(treasuryId, ruleId)) !== null;
  return outcome === "in_flight";
}

/** A read-back that fails leaves the proposal unknown rather than failing a draft that landed. */
async function readBack(reader: SquadsReader, multisig: string, transactionIndex: number): Promise<ProposalState | null> {
  try {
    return await reader.readProposal(multisig, transactionIndex);
  } catch {
    return null;
  }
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
