import { deriveSquadsProposal, deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { DraftStore, StoredDraft } from "../data/squad-draft-repository";
import type { DraftSender, SquadsReader } from "../data/squads-chain";
import type { BrokenRuleInput } from "../domain/broken-rule";
import { draftMemo } from "../domain/draft-memo";
import { sizeDraft } from "../domain/draft-size";
import { CANNOT_PROPOSE_LINE, MAINNET_READ_ONLY_LINE, checkProposer } from "../domain/proposer-permission";
import { explorerTxUrl, isOpen, squadsProposalUrl, type DraftOutcome, type ProposalState, type VoteDraft } from "../domain/vote-draft";

/** The treasury a vote is drafted for: its id, network, watched address (a vault) and the Squads multisig that owns it. */
export type DraftTreasury = { id: string; network: SolanaNetwork; address: string; multisig: string | null };

export type DraftDeps = {
  reader: SquadsReader;
  /** null when no proposer key is configured on this server. */
  sender: DraftSender | null;
  store: DraftStore;
  /** Where the stand-in transfer goes. */
  destination: string;
  /** Reports a draft that landed on chain but could not be stored (no secrets in it). */
  onStoreFailure?: (draft: VoteDraft) => void;
};

export type Availability = { available: true; threshold: number; transactionIndex: number } | { available: false; reason: string };

/** Drafts only ever go to vault 0, the treasury's main vault. */
const VAULT_INDEX = 0;
const NO_KEY_LINE = "Thresh's proposer key isn't set up on this server, so it can't draft votes.";
const NOT_MAIN_VAULT_LINE = "Thresh drafts votes only for a Squads' main vault (vault 0), and this treasury is another address.";
const NO_SOL_LINE = "The vault has no SOL to move, so there is nothing to draft.";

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
 * may not propose. While an earlier draft for the same rule is still open on
 * chain, returns that one instead of drafting again. Thresh never approves or
 * executes: the proposer key cannot (checked above) and nothing here tries.
 */
export async function draftVote(deps: DraftDeps, treasury: DraftTreasury, rule: BrokenRuleInput): Promise<DraftOutcome> {
  const availability = await checkDraftAvailability(deps, treasury);
  if (!availability.available) return { status: "refused", reason: availability.reason };
  const multisig = treasury.multisig as string;
  const sender = deps.sender as DraftSender;

  if (rule.ruleId) {
    const previous = await deps.store.latestForRule(treasury.id, rule.ruleId);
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
  const { signature } = await sender.send({ multisig, transactionIndex, vaultIndex: VAULT_INDEX, destination: deps.destination, lamports: size.lamports, memo });
  const proposalPda = deriveSquadsProposal(multisig, transactionIndex);

  const draft: VoteDraft = {
    ruleId: rule.ruleId,
    multisig,
    transactionIndex,
    proposalPda,
    signature,
    explorerUrl: explorerTxUrl(signature),
    squadsUrl: squadsProposalUrl(),
    threshold: availability.threshold,
    proposal: await readBack(deps.reader, multisig, transactionIndex),
    transfer: { lamports: size.lamports, destination: deps.destination, basis: size.basis },
    memo,
  };
  try {
    await deps.store.add({ ruleId: rule.ruleId, treasuryId: treasury.id, multisig, transactionIndex, proposalPda, signature });
  } catch {
    // The vote exists on chain either way; show it, and report that it was not stored.
    deps.onStoreFailure?.(draft);
  }
  return { status: "drafted", draft };
}

/** A read-back that fails leaves the proposal unknown rather than failing a draft that landed. */
async function readBack(reader: SquadsReader, multisig: string, transactionIndex: number): Promise<ProposalState | null> {
  try {
    return await reader.readProposal(multisig, transactionIndex);
  } catch {
    return null;
  }
}

function fromStored(row: StoredDraft, threshold: number, proposal: ProposalState): VoteDraft {
  return {
    ruleId: row.ruleId,
    multisig: row.multisig,
    transactionIndex: row.transactionIndex,
    proposalPda: row.proposalPda,
    signature: row.signature,
    explorerUrl: explorerTxUrl(row.signature),
    squadsUrl: squadsProposalUrl(),
    threshold,
    proposal,
    transfer: null,
    memo: null,
  };
}
