import type { VersionedTransaction } from "@solana/web3.js";

import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { DraftWithTreasury } from "../data/squad-draft-repository";
import type { Simulation } from "../data/squads-chain";
import { SAFETY_CHECK_LINE, lighthouseRefused, lighthouseSendLog, type BuiltVote, type VoteChainState, type VoteInput, type VoteMatch } from "../data/vote-chain";
import { swapFromMemo, type SwapWords } from "../domain/draft-memo";
import { refundsOf, type DepositRefunds } from "../domain/vote-card";
import { draftLink, explorerTxUrl, offersRedraft, squadsProposalUrl } from "../domain/vote-draft";
import { describeEffect, refuseAll, voteRights, votersOf, type ProposalVotes, type VoteAction, type VoteRights } from "../domain/vote-rights";

/** One network's chain, as voting uses it. No key: the member's wallet signs. */
export type VoteChain = {
  read(multisig: string, transactionIndex: number): Promise<VoteChainState>;
  /** The vote's instructions for the member. */
  instructions(input: VoteInput): Promise<BuiltVote>;
  /** The unsigned transaction with a fresh blockhash; the member pays the fee. */
  compile(member: string, built: BuiltVote): Promise<VersionedTransaction>;
  simulate(tx: VersionedTransaction): Promise<Simulation>;
  /** Sends (preflight on) and waits for confirmation; throws VoteSendError with a reason safe to show. */
  sendAndConfirm(tx: VersionedTransaction): Promise<string>;
  matches(signed: VersionedTransaction, member: string, expected: BuiltVote): VoteMatch;
  decode(base64: string): VersionedTransaction;
};

export type VoteDeps = {
  drafts: {
    getWithTreasury(id: string): Promise<DraftWithTreasury | null>;
    /** The newest draft for the rule known to be on chain (decides whether this one is the rule's latest). */
    latestSubmittedForRule(treasuryId: string, ruleId: string): Promise<{ id: string } | null>;
  };
  chain(network: SolanaNetwork): VoteChain;
};

/** A send or confirm that failed; the message is safe to show (program errors, never the RPC URL). */
export class VoteSendError extends Error {
  constructor(
    message: string,
    /** The simulation log lines of a refused send (empty otherwise). */
    readonly logs: readonly string[] = [],
  ) {
    super(message);
    this.name = "VoteSendError";
  }
}

/** A vote as the vote page and the vote panel show it, read on chain now. */
export type VoteView = {
  draftId: string;
  network: SolanaNetwork;
  /** The watched treasury (vault 0). */
  vault: string;
  multisig: string;
  transactionIndex: number;
  proposalPda: string;
  /** The rule this vote was drafted for; null for a draft with no rule. */
  ruleId: string | null;
  /** Offer "Make a fresh one": this is the rule's latest proposal on mainnet and it was cancelled or rejected. */
  redraft: boolean;
  threshold: number | null;
  /** Members with Vote permission (one bar each on the card); null when the Squad wasn't read. */
  voters: number | null;
  proposal: ProposalVotes | null;
  /** What executing it does, in words. */
  effect: string;
  memo: string | null;
  /** The swap its memo names (mainnet), with the Jupiter quote time. */
  swap: SwapWords | null;
  explorerUrl: string;
  squadsUrl: string | null;
  /** The logged-in wallet, null when nobody is. */
  wallet: string | null;
  /** The logged-in wallet is a member of the Squad (any permission), read on chain. */
  member: boolean;
  /** Whether the Squad refunds the rent of closed proposals (its rentCollector); unknown when the Squad wasn't read. */
  depositRefunds: DepositRefunds;
  rights: VoteRights;
};

/** A refusal: `error` is the line to show; `technical` and `logs` (set when the wallet's safety check refused it) go under Details. */
export type VoteResult<T> = { ok: true; data: T } | { ok: false; error: string; technical?: string; logs?: readonly string[] };

/** The unsigned transaction to show and sign, with its simulation. */
export type PreparedVote = {
  action: VoteAction;
  /** Base64 of the unsigned transaction. */
  transaction: string;
  /** What it does, in a line. */
  summary: string;
  feePayer: string;
  simulation: Simulation;
};

export type SubmittedVote = { signature: string; explorerUrl: string };

export const NO_DRAFT_LINE = "That vote isn't one Thresh drafted.";
/** A failed lookup of newer drafts only hides the button: it never fails the read of the vote. */
async function isRedraftable(deps: VoteDeps, { draft, treasury }: DraftWithTreasury, proposal: ProposalVotes | null): Promise<boolean> {
  const status = proposal?.status ?? null;
  if (!draft.ruleId || (status !== "Cancelled" && status !== "Rejected")) return false;
  const latest = await deps.drafts.latestSubmittedForRule(treasury.id, draft.ruleId).catch(() => null);
  return offersRedraft({ status, ruleId: draft.ruleId, network: treasury.network, isLatestForRule: latest !== null && latest.id === draft.id });
}

const READ_FAILED_LINE = (network: SolanaNetwork) => `Couldn't read the vote on Solana ${network} just now. Try again in a moment.`;
const ACTION_WORD: Record<VoteAction, string> = { approve: "Approve", reject: "Reject", execute: "Execute", cancel: "Cancel" };
/** Logs shown under a failed simulation. */
const SIMULATION_LOG_LINES = 8;

type Loaded = { found: DraftWithTreasury; chain: VoteChain; state: VoteChainState; view: VoteView };

async function load(deps: VoteDeps, draftId: string, wallet: string | null): Promise<Loaded | null> {
  const found = await deps.drafts.getWithTreasury(draftId);
  if (!found) return null;
  const { draft, treasury } = found;
  const chain = deps.chain(treasury.network);
  const state = await chain.read(draft.multisig, draft.transactionIndex);
  const rights = state.multisig
    ? voteRights({ wallet, members: state.multisig.members, threshold: state.multisig.threshold, transactionIndex: draft.transactionIndex, staleTransactionIndex: state.multisig.staleTransactionIndex, proposal: state.proposal })
    : refuseAll(`No Squads multisig was found on ${treasury.network} at ${draft.multisig}.`);
  const memo = state.effect?.memo ?? null;
  const view: VoteView = {
    draftId: draft.id,
    network: treasury.network,
    vault: treasury.address,
    multisig: draft.multisig,
    transactionIndex: draft.transactionIndex,
    proposalPda: draft.proposalPda,
    ruleId: draft.ruleId,
    redraft: await isRedraftable(deps, found, state.proposal),
    threshold: state.multisig?.threshold ?? null,
    voters: state.multisig ? votersOf(state.multisig.members) : null,
    proposal: state.proposal,
    effect: describeEffect(state.effect, shortenAddress),
    memo,
    swap: swapFromMemo(memo),
    explorerUrl: draftLink(draft.signature, draft.proposalPda, treasury.network),
    squadsUrl: squadsProposalUrl(treasury.network, treasury.address),
    wallet,
    member: wallet !== null && (state.multisig?.members.some((m) => m.key === wallet) ?? false),
    depositRefunds: refundsOf(state.multisig ? state.multisig.rentCollector : undefined),
    rights,
  };
  return { found, chain, state, view };
}

/** The vote behind a stored draft, read on chain now, with what this wallet may do. null when there is no such draft. */
export async function loadVote(deps: VoteDeps, draftId: string, wallet: string | null): Promise<VoteView | null> {
  return (await load(deps, draftId, wallet))?.view ?? null;
}

/** The checks every action makes first: the draft exists, the chain answers, and this wallet may do this now. */
async function allowed(deps: VoteDeps, draftId: string, wallet: string | null, action: VoteAction): Promise<VoteResult<Loaded & { input: VoteInput }>> {
  let loaded: Loaded | null;
  try {
    loaded = await load(deps, draftId, wallet);
  } catch {
    const network = (await deps.drafts.getWithTreasury(draftId).catch(() => null))?.treasury.network ?? "devnet";
    return { ok: false, error: READ_FAILED_LINE(network) };
  }
  if (!loaded) return { ok: false, error: NO_DRAFT_LINE };
  const right = loaded.view.rights[action];
  if (!right.allowed) return { ok: false, error: right.reason };
  // allowed implies a wallet: voteRights refuses everything without one.
  return { ok: true, data: { ...loaded, input: { action, multisig: loaded.view.multisig, transactionIndex: loaded.view.transactionIndex, member: wallet as string } } };
}

/**
 * The unsigned approve, reject, cancel or execute transaction for the logged-in
 * wallet, simulated before it is shown: nothing is signed or sent here, and
 * no server key is involved (the member pays the fee and signs).
 */
export async function prepareVote(deps: VoteDeps, draftId: string, wallet: string | null, action: VoteAction): Promise<VoteResult<PreparedVote>> {
  const check = await allowed(deps, draftId, wallet, action);
  if (!check.ok) return check;
  const { chain, input, view } = check.data;
  try {
    const built = await chain.instructions(input);
    const tx = await chain.compile(input.member, built);
    const simulation = await chain.simulate(tx);
    return {
      ok: true,
      data: {
        action,
        transaction: Buffer.from(tx.serialize()).toString("base64"),
        summary: `${ACTION_WORD[action]} proposal #${view.transactionIndex} of Squad ${shortenAddress(view.multisig)} on ${view.network}`,
        feePayer: input.member,
        simulation: { ...simulation, logs: simulation.ok ? [] : simulation.logs.slice(-SIMULATION_LOG_LINES) },
      },
    };
  } catch {
    return { ok: false, error: READ_FAILED_LINE(view.network) };
  }
}

/**
 * Sends a transaction the logged-in wallet signed, only when it is the vote
 * prepareVote builds for that wallet now (same instructions, same signer and
 * fee payer), and waits for confirmation.
 */
export async function submitVote(deps: VoteDeps, draftId: string, wallet: string | null, action: VoteAction, signedBase64: string): Promise<VoteResult<SubmittedVote>> {
  const check = await allowed(deps, draftId, wallet, action);
  if (!check.ok) return check;
  const { chain, input, view } = check.data;
  let signed: VersionedTransaction;
  try {
    signed = chain.decode(signedBase64);
  } catch {
    return { ok: false, error: "That isn't a signed transaction." };
  }
  let expected: BuiltVote;
  try {
    expected = await chain.instructions(input);
  } catch {
    return { ok: false, error: READ_FAILED_LINE(view.network) };
  }
  const match = chain.matches(signed, input.member, expected);
  if (!match.ok) return { ok: false, error: match.reason };
  try {
    const signature = await chain.sendAndConfirm(signed);
    return { ok: true, data: { signature, explorerUrl: explorerTxUrl(signature, view.network) } };
  } catch (error) {
    if (!(error instanceof VoteSendError)) return { ok: false, error: `Couldn't send the vote on ${view.network}. Try again in a moment.` };
    if (!lighthouseRefused(error.logs)) return { ok: false, error: error.message };
    console.error(lighthouseSendLog(input.action, input.transactionIndex, signed, expected.lookupTables));
    return { ok: false, error: SAFETY_CHECK_LINE, technical: error.message, logs: error.logs };
  }
}
