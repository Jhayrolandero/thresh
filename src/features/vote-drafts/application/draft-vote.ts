import { deriveSquadsProposal, deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { DraftTransactionError } from "../data/draft-errors";
import type { DraftStore, StoredDraft } from "../data/squad-draft-repository";
import type { DraftSender, SquadsReader } from "../data/squads-chain";
import type { BrokenRuleInput } from "../domain/broken-rule";
import { draftMemo } from "../domain/draft-memo";
import { sizeDraft } from "../domain/draft-size";
import { CANNOT_PROPOSE_LINE, MAINNET_READ_ONLY_LINE, checkProposer } from "../domain/proposer-permission";
import { draftLink, isOpen, squadsProposalUrl, type DraftOutcome, type ProposalState, type VoteDraft } from "../domain/vote-draft";

/** The treasury a vote is drafted for: its id, network, watched address (a vault) and the Squads multisig that owns it. */
export type DraftTreasury = { id: string; network: SolanaNetwork; address: string; multisig: string | null };

export type DraftDeps = {
  reader: SquadsReader;
  /** null when no proposer key is configured on this server. */
  sender: DraftSender | null;
  store: DraftStore;
  /** Where the stand-in transfer goes. */
  destination: string;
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

const NO_KEY_LINE = "Thresh's proposer key isn't set up on this server, so it can't draft votes.";
const NOT_MAIN_VAULT_LINE = "Thresh drafts votes only for a Squads' main vault (vault 0), and this treasury is another address.";
const NO_SOL_LINE = "The vault has no SOL to move, so there is nothing to draft.";
export const IN_FLIGHT_LINE = "A vote for this rule is being drafted right now. Check again in a minute.";

/**
 * Whether Thresh may draft a vote on this treasury: devnet only, a Squads
 * multisig, and Thresh a member of it that can propose and nothing more
 * (read on chain now, from the multisig account).
 */
export async function checkDraftAvailability(deps: Pick<DraftDeps, "reader" | "sender">, treasury: DraftTreasury): Promise<Availability> {
  if (treasury.network !== "devnet") return { available: false, reason: MAINNET_READ_ONLY_LINE };
  if (!treasury.multisig) return { available: false, reason: `${CANNOT_PROPOSE_LINE}: this treasury is not a Squads vault.` };
  // The stand-in transfer leaves vault 0: only draft when that is the treasury being watched.
  if (deriveSquadsVault(treasury.multisig, VAULT_INDEX) !== treasury.address) return { available: false, reason: NOT_MAIN_VAULT_LINE };
  if (!deps.sender) return { available: false, reason: NO_KEY_LINE };
  const state = await deps.reader.readMultisig(treasury.multisig);
  if (!state) return { available: false, reason: `${CANNOT_PROPOSE_LINE}: no Squads v4 multisig was found on devnet.` };
  const proposer = checkProposer(state.members, deps.sender.proposer);
  if (!proposer.ok) return { available: false, reason: proposer.reason };
  return { available: true, threshold: state.threshold, transactionIndex: state.transactionIndex };
}

/**
 * Drafts a Squads vote for a broken rule: a stand-in SOL transfer out of vault
 * 0, sized from the rule when it can be, with the reason as a Memo, created
 * with its proposal by the proposer. Refuses (with the reason) where Thresh
 * may not propose. Thresh never approves or executes.
 *
 * One vote per rule at a time: a draft is reserved as a pending row (its
 * expected transaction index and proposal) before anything is sent, and the
 * store allows one pending row per rule, so concurrent requests cannot both
 * send. A pending row left by a crash, a lost write or an unconfirmed send is
 * settled from chain before another draft is allowed. While the rule's latest
 * vote is still open on chain, that vote is returned instead.
 */
export async function draftVote(deps: DraftDeps, treasury: DraftTreasury, rule: BrokenRuleInput): Promise<DraftOutcome> {
  const availability = await checkDraftAvailability(deps, treasury);
  if (!availability.available) return { status: "refused", reason: availability.reason };
  const multisig = treasury.multisig as string;
  const sender = deps.sender as DraftSender;

  if (rule.ruleId) {
    const pending = await deps.store.pendingForRule(treasury.id, rule.ruleId);
    if (pending && (await settlePending(deps, sender.proposer, pending)) === "in_flight") return { status: "refused", reason: IN_FLIGHT_LINE };
    const previous = await deps.store.latestSubmittedForRule(treasury.id, rule.ruleId);
    if (previous) {
      const proposal = await deps.reader.readProposal(previous.multisig, previous.transactionIndex);
      if (proposal && isOpen(proposal.status)) {
        return { status: "already_open", draft: fromStored(previous, availability.threshold, proposal) };
      }
    }
  }

  const vault = deriveSquadsVault(multisig, VAULT_INDEX);
  const size = sizeDraft(rule.shareCap, await deps.reader.vaultLamports(vault));
  if (size.lamports <= 0) return { status: "refused", reason: NO_SOL_LINE };

  const memo = draftMemo(rule.ruleText, rule.now);
  const transactionIndex = availability.transactionIndex + 1;
  const proposalPda = deriveSquadsProposal(multisig, transactionIndex);
  const reservation = await deps.store.reserve({ treasuryId: treasury.id, ruleId: rule.ruleId, multisig, transactionIndex, proposalPda });
  if (!reservation) return { status: "refused", reason: IN_FLIGHT_LINE };

  const signature = await sendAndConfirm(deps, sender, reservation, {
    multisig,
    transactionIndex,
    vaultIndex: VAULT_INDEX,
    destination: deps.destination,
    lamports: size.lamports,
    memo,
  });

  const draft: VoteDraft = {
    ruleId: rule.ruleId,
    multisig,
    transactionIndex,
    proposalPda,
    signature,
    explorerUrl: draftLink(signature, proposalPda),
    squadsUrl: squadsProposalUrl(),
    threshold: availability.threshold,
    proposal: await readBack(deps.reader, multisig, transactionIndex),
    transfer: { lamports: size.lamports, destination: deps.destination, basis: size.basis },
    memo,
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
async function sendAndConfirm(deps: DraftDeps, sender: DraftSender, reservation: StoredDraft, plan: Parameters<DraftSender["send"]>[0]): Promise<string> {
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

/** A stored draft as the app shows it (the transfer and memo are on chain, not stored). */
export function fromStored(row: StoredDraft, threshold: number, proposal: ProposalState): VoteDraft {
  return {
    ruleId: row.ruleId,
    multisig: row.multisig,
    transactionIndex: row.transactionIndex,
    proposalPda: row.proposalPda,
    signature: row.signature,
    explorerUrl: draftLink(row.signature, row.proposalPda),
    squadsUrl: squadsProposalUrl(),
    threshold,
    proposal,
    transfer: null,
    memo: null,
  };
}
