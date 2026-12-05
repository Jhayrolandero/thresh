import { deriveSquadsProposal, deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { DraftTransactionError } from "../data/draft-errors";
import type { SwapQuoter } from "../data/jupiter-client";
import type { DraftStore, StoredDraft } from "../data/squad-draft-repository";
import type { DraftPlan, DraftSender, Simulation, SquadsReader } from "../data/squads-chain";
import type { BrokenRuleInput } from "../domain/broken-rule";
import { draftMemo, isSwapMemo } from "../domain/draft-memo";
import { LAMPORTS_PER_SOL, formatSol, sizeDraft } from "../domain/draft-size";
import { CANNOT_PROPOSE_LINE, MAINNET_READ_ONLY_LINE, checkProposer } from "../domain/proposer-permission";
import type { HoldingsView } from "../domain/swap-plan";
import { draftLink, isOpen, squadsProposalUrl, type DraftOutcome, type ProposalState, type VoteDraft } from "../domain/vote-draft";
import { planMainnetVote } from "./swap-vote";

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
  /** Reports a draft that landed on chain but whose row could not be marked submitted (it stays pending until settled). */
  onStoreFailure?: (draft: VoteDraft) => void;
  now?: () => number;
};

export type Availability = { available: true; threshold: number; transactionIndex: number } | { available: false; reason: string };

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

const NO_KEY_LINE = "Thresh's proposer key isn't set up on this server, so it can't draft votes.";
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
  return { available: false, reason: `${MAINNET_READ_ONLY_LINE}. ${result.reason}` };
}

async function checkSquad(deps: Pick<DraftDeps, "reader" | "sender">, treasury: DraftTreasury): Promise<Availability> {
  if (!treasury.multisig) return { available: false, reason: `${CANNOT_PROPOSE_LINE}: this treasury is not a Squads vault.` };
  // The vote acts on vault 0: only draft when that is the treasury being watched.
  if (deriveSquadsVault(treasury.multisig, VAULT_INDEX) !== treasury.address) return { available: false, reason: NOT_MAIN_VAULT_LINE };
  if (!deps.sender) return { available: false, reason: NO_KEY_LINE };
  const state = await deps.reader.readMultisig(treasury.multisig);
  if (!state) return { available: false, reason: `${CANNOT_PROPOSE_LINE}: no Squads v4 multisig was found on ${treasury.network}.` };
  const proposer = checkProposer(state.members, deps.sender.proposer);
  if (!proposer.ok) return { available: false, reason: proposer.reason };
  return { available: true, threshold: state.threshold, transactionIndex: state.transactionIndex };
}

type Ready = { ok: true; availability: Extract<Availability, { available: true }>; multisig: string; sender: DraftSender } | { ok: false; reason: string };

/** Availability, then (mainnet) the proposer's balance: it pays the rent and fees. */
async function ready(deps: DraftDeps, treasury: DraftTreasury): Promise<Ready> {
  const availability = await checkDraftAvailability(deps, treasury);
  if (!availability.available) return { ok: false, reason: availability.reason };
  const sender = deps.sender as DraftSender;
  if (treasury.network === "mainnet") {
    const lamports = await deps.reader.lamports(sender.proposer);
    if (lamports < MIN_MAINNET_PROPOSER_LAMPORTS) {
      return {
        ok: false,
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
  if (!check.ok) return { status: "refused", reason: check.reason };
  const { availability, multisig, sender } = check;

  if (rule.ruleId) {
    const pending = await deps.store.pendingForRule(treasury.id, rule.ruleId);
    if (pending && (await settlePending(deps, sender.proposer, pending)) === "in_flight") return { status: "refused", reason: IN_FLIGHT_LINE };
    const previous = await deps.store.latestSubmittedForRule(treasury.id, rule.ruleId);
    if (previous) {
      const proposal = await deps.reader.readProposal(previous.multisig, previous.transactionIndex);
      if (proposal && isOpen(proposal.status)) {
        const memo = await deps.reader.vaultMemo(previous.multisig, previous.transactionIndex).catch(() => null);
        return { status: "already_open", draft: fromStored(previous, { threshold: availability.threshold, proposal, network: treasury.network, vault: treasury.address, memo }) };
      }
    }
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

/**
 * A pending draft's outcome, from chain: "landed" when the proposal at its
 * expected index exists and Thresh created that transaction (marked
 * submitted); "failed" when the index went to someone else, or nothing landed
 * and the send has expired (marked failed); otherwise still "in_flight".
 * A chain read that fails throws: no second draft on a guess.
 */
export async function settlePending(deps: Pick<DraftDeps, "reader" | "store" | "now">, proposer: string, pending: StoredDraft): Promise<"landed" | "failed" | "in_flight"> {
  const proposal = await deps.reader.readProposal(pending.multisig, pending.transactionIndex);
  if (proposal) {
    const creator = await deps.reader.transactionCreator(pending.multisig, pending.transactionIndex);
    if (creator === proposer) {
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

/** A read-back that fails leaves the proposal unknown rather than failing a draft that landed. */
async function readBack(reader: SquadsReader, multisig: string, transactionIndex: number): Promise<ProposalState | null> {
  try {
    return await reader.readProposal(multisig, transactionIndex);
  } catch {
    return null;
  }
}

export type StoredContext = { threshold: number; proposal: ProposalState; network: SolanaNetwork; vault: string; memo: string | null };

/**
 * A stored draft as the app shows it. Only its address is stored: what it
 * does is on chain, so the memo is read back from the vault transaction (it
 * names the swap and its quote time on mainnet).
 */
export function fromStored(row: StoredDraft, { threshold, proposal, network, vault, memo }: StoredContext): VoteDraft {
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
    proposal,
    transfer: null,
    swap: null,
    action: network === "mainnet" && memo ? (isSwapMemo(memo) ? "swap" : "memo") : null,
    memo,
  };
}
