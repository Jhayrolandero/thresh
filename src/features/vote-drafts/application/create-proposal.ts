import type { VersionedTransaction } from "@solana/web3.js";

import { deriveSquadsProposal, deriveSquadsVault, type DecodedMultisigState } from "@/features/treasury/data/solana/squads";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { DraftTransactionError } from "../data/draft-errors";
import type { SwapQuoter } from "../data/jupiter-client";
import type { SuggestionStore, SuggestionWithTreasury } from "../data/squad-draft-repository";
import type { DraftPlan, Simulation, SquadsReader } from "../data/squads-chain";
import { SAFETY_CHECK_LINE, lighthouseRefused, lighthouseSendLog, transactionSignature, type BuiltVote, type VoteMatch } from "../data/vote-chain";
import { quoteTime, type SwapTarget } from "../domain/swap-plan";
import { explorerTxUrl, votePagePath } from "../domain/vote-draft";
import type { ActionRight } from "../domain/vote-rights";
import {
  PREPARED_TTL_MS,
  STALE_INDEX_LINE,
  SUGGESTION_CLOSED_LINE,
  checkPrepared,
  createRight,
  creationCostLine,
  toVoteSuggestion,
  type VoteSuggestion,
} from "../domain/vote-suggestion";
import { MEMBER_ROUTE_FIT } from "./draft-vote";
import { planTargetSwap } from "./swap-vote";

/**
 * Level 1 (brief, 2026-12-06): a squad member with Propose permission turns Thresh's suggestion into a real Squads
 * proposal with their own wallet. The server takes a fresh Jupiter quote and route, builds vault_transaction_create
 * and proposal_create with the member as creator and rent payer at the multisig's next index, simulates it and saves
 * it; the member signs; the server sends it only when it is exactly that transaction, still at that index. No Thresh
 * key anywhere on this path.
 */

/** The create transaction as built for a member, measured: nothing is sent. */
export type BuiltCreate = {
  transaction: VersionedTransaction;
  simulation: Simulation;
  /** What the member pays (rent of the vault transaction and proposal accounts, plus the network fee); null when it couldn't be measured. */
  costLamports: number | null;
  bytes: number;
};

/** One network's chain as the create flow uses it. No key: the member's wallet signs. */
export type CreateChain = {
  reader: Pick<SquadsReader, "readMultisig" | "tokenBalance" | "lookupTables">;
  /** null where Jupiter is not used (devnet). */
  jupiter: SwapQuoter | null;
  /** The vault's own message as members would execute it, the member paying the simulated fee. */
  simulateVault(plan: DraftPlan, feePayer: string): Promise<Simulation>;
  /** The member's create with a fresh blockhash, simulated (sigVerify off) and measured. Sends nothing. */
  build(plan: DraftPlan, member: string): Promise<BuiltCreate>;
  /**
   * Sends with preflight. Throws DraftTransactionError: outcome "failed" (safe to show) when the node refused it, so
   * nothing landed; "unknown" when its answer was lost, so it may still land.
   */
  send(tx: VersionedTransaction): Promise<string>;
  /** Waits for confirmation; throws DraftTransactionError with outcome "failed" or "unknown". */
  confirm(signature: string): Promise<void>;
  decode(base64: string): VersionedTransaction;
  /** The saved transaction as the instructions a signed one is compared with. */
  expected(unsigned: VersionedTransaction): BuiltVote;
  matches(signed: VersionedTransaction, member: string, expected: BuiltVote): VoteMatch;
};

export type CreateDeps = { store: SuggestionStore; chain(network: SolanaNetwork): CreateChain; now(): number };

/** A suggestion as its card and page show it, with whether the logged-in wallet may create it (and why not). */
export type SuggestionView = {
  suggestion: VoteSuggestion;
  /** false once the watch closed it (its rule read not broken any more). */
  open: boolean;
  threshold: number | null;
  wallet: string | null;
  create: ActionRight;
};

/** The unsigned create to review and sign. */
export type PreparedCreateView = {
  /** Base64 of the unsigned transaction. */
  transaction: string;
  transactionIndex: number;
  /** "Create proposal #12 on Squad DYyp…mxL8 (mainnet)". */
  summary: string;
  /** What the swap does, in words, with the fresh quote. */
  does: string;
  /** "Sell 0.0147 SOL → about 0.88 USDC": the modal's first row. */
  swapText: string;
  /** What the member pays now in lamports; null when it couldn't be measured. */
  costLamports: number | null;
  /** Approvals the proposal needs before the vault moves money; null when the Squad wasn't read. */
  threshold: number | null;
  /** "Creating this costs about X SOL from your wallet (...)"; null when it couldn't be measured. */
  cost: string | null;
  feePayer: string;
  simulation: Simulation;
  bytes: number;
};

export type CreatedProposal = { draftId: string; signature: string; explorerUrl: string; path: string };

/** rebuild: the transaction must be built again (stale index, expired, another wallet); the panel reviews again. */
/** A refusal: `error` is the line to show; `technical` and `logs` (set when the wallet's safety check refused it) go under Details. */
export type CreateResult<T> = { ok: true; data: T } | { ok: false; error: string; rebuild?: boolean; technical?: string; logs?: readonly string[] };

export const NO_SUGGESTION_LINE = "That suggestion isn't one Thresh made, or a member already created it.";
/** This attempt was settled, or replaced by a later one, while it was being sent: nothing is written for it. */
export const SUPERSEDED_LINE = "This suggestion changed while your proposal was being sent. Reload to see where it stands.";
const READ_FAILED_LINE = (network: SolanaNetwork) => `Couldn't read the Squad on Solana ${network} just now. Try again in a moment.`;
const SIMULATION_LOG_LINES = 8;
const VAULT_INDEX = 0;

type Loaded = { found: SuggestionWithTreasury; chain: CreateChain; state: DecodedMultisigState | null; view: SuggestionView };

async function load(deps: CreateDeps, id: string, wallet: string | null): Promise<Loaded | null> {
  const found = await deps.store.getSuggestion(id);
  if (!found) return null;
  const { suggestion: row, treasury } = found;
  const chain = deps.chain(treasury.network);
  const state = await chain.reader.readMultisig(row.multisig);
  const open = row.status === "suggested";
  const create: ActionRight = !open
    ? { allowed: false, reason: SUGGESTION_CLOSED_LINE }
    : state
      ? createRight(wallet, state.members)
      : { allowed: false, reason: `No Squads multisig was found on ${treasury.network} at ${row.multisig}.` };
  const view: SuggestionView = { suggestion: toVoteSuggestion(row, treasury), open, threshold: state?.threshold ?? null, wallet, create };
  return { found, chain, state, view };
}

/** A suggestion with what this wallet may do, read on chain now. null when there is no such (uncreated) suggestion. */
export async function loadSuggestion(deps: CreateDeps, id: string, wallet: string | null): Promise<SuggestionView | null> {
  return (await load(deps, id, wallet))?.view ?? null;
}

type Allowed = Loaded & { state: DecodedMultisigState; wallet: string };

async function allowed(deps: CreateDeps, id: string, wallet: string | null): Promise<CreateResult<Allowed>> {
  let loaded: Loaded | null;
  try {
    loaded = await load(deps, id, wallet);
  } catch {
    const network = (await deps.store.getSuggestion(id).catch(() => null))?.treasury.network ?? "mainnet";
    return { ok: false, error: READ_FAILED_LINE(network) };
  }
  if (!loaded) return { ok: false, error: NO_SUGGESTION_LINE };
  if (!loaded.view.create.allowed) return { ok: false, error: loaded.view.create.reason };
  // allowed implies a wallet and a multisig read (createRight refuses without them).
  return { ok: true, data: { ...loaded, state: loaded.state as DecodedMultisigState, wallet: wallet as string } };
}

/**
 * Builds the member's create from a fresh quote and saves it for that wallet (it expires): the stored mints and
 * sell amount (capped at what the vault holds now), a fresh route down the same ladder, simulated from the vault,
 * that fits one transaction with headroom; then the create at the next transaction index, simulated. Nothing is
 * signed or sent. When no route fits, says so and offers nothing to sign.
 */
export async function prepareCreate(deps: CreateDeps, id: string, wallet: string | null): Promise<CreateResult<PreparedCreateView>> {
  const check = await allowed(deps, id, wallet);
  if (!check.ok) return check;
  const { found, chain, state } = check.data;
  const member = check.data.wallet;
  const { suggestion: row, treasury } = found;
  if (!chain.jupiter) return { ok: false, error: "Thresh can't reach Jupiter from this server, so it can't build the swap now." };
  const details = row.suggestion;
  const amountRaw = BigInt(details.sell.amountRaw);
  const target: SwapTarget = {
    sell: { mint: details.sell.mint, symbol: details.sell.symbol, decimals: details.sell.decimals, amountRaw, valueUsd: null, stable: false },
    amountRaw,
    buy: { mint: details.buy.mint, symbol: details.buy.symbol, decimals: details.buy.decimals },
    basis: "rule_action",
    suggestion: `Suggested: sell ${toVoteSuggestion(row, treasury).sell} for ${details.buy.symbol}.`,
  };
  try {
    const planned = await planTargetSwap(
      { jupiter: chain.jupiter, reader: chain.reader, simulateVault: (plan) => chain.simulateVault(plan, member), now: deps.now },
      { multisig: row.multisig, vault: deriveSquadsVault(row.multisig, VAULT_INDEX), vaultIndex: VAULT_INDEX, rule: { ruleId: row.ruleId, ruleText: details.ruleText, now: details.now, shareCap: null }, holdings: null },
      target,
      MEMBER_ROUTE_FIT,
    );
    if (!planned.trade || !planned.swap) {
      return { ok: false, error: `No swap route fits one transaction right now (${planned.noSwap ?? "no route was found."}), so there is nothing to create. Try again later.` };
    }
    const transactionIndex = state.transactionIndex + 1;
    const built = await chain.build({ ...planned.plan, transactionIndex }, member);
    const transaction = Buffer.from(built.transaction.serialize()).toString("base64");
    await deps.store.savePrepared(row.id, { member, transactionIndex, transaction, expiresAt: deps.now() + PREPARED_TTL_MS });
    const { swap } = planned;
    return {
      ok: true,
      data: {
        transaction,
        transactionIndex,
        summary: `Create proposal #${transactionIndex} on Squad ${shortenAddress(row.multisig)} (${treasury.network})`,
        does: `Swap inside the vault: sell ${swap.sell} for ~${swap.receive} (at least ${swap.minimumReceive}, Jupiter quote ${quoteTime(swap.quotedAt)}).`,
        swapText: `Sell ${swap.sell} → about ${swap.receive}`,
        costLamports: built.costLamports,
        threshold: state.threshold,
        cost: built.costLamports !== null ? creationCostLine(built.costLamports) : null,
        feePayer: member,
        simulation: { ...built.simulation, logs: built.simulation.ok ? [] : built.simulation.logs.slice(-SIMULATION_LOG_LINES) },
        bytes: built.bytes,
      },
    };
  } catch {
    return { ok: false, error: READ_FAILED_LINE(treasury.network) };
  }
}

/**
 * Sends the create the logged-in member signed, only when it is exactly the transaction saved for that wallet (its
 * compute budget and the wallet's allowed Lighthouse assertions aside), not expired, and the multisig's next index is
 * still the one it was built for: otherwise it fails cleanly and the panel builds it again. Sent with preflight; once
 * confirmed the row is a submitted draft created by the member, shown and voted on like any of Thresh's. A send that
 * definitely failed makes it the rule's suggestion again; one whose outcome is unknown stays pending, settled later by the
 * signature saved before it was sent.
 */
export async function submitCreate(deps: CreateDeps, id: string, wallet: string | null, signedBase64: string): Promise<CreateResult<CreatedProposal>> {
  const check = await allowed(deps, id, wallet);
  if (!check.ok) return check;
  const { found, chain, state } = check.data;
  const member = check.data.wallet;
  const { suggestion: row, treasury } = found;
  const prepared = checkPrepared(row.prepared, { wallet: member, now: deps.now(), nextIndex: state.transactionIndex + 1 });
  if (!prepared.ok) {
    if (prepared.reason === STALE_INDEX_LINE) await deps.store.savePrepared(row.id, null).catch(() => undefined);
    return { ok: false, error: prepared.reason, rebuild: prepared.rebuild };
  }
  let signed: VersionedTransaction;
  try {
    signed = chain.decode(signedBase64);
  } catch {
    return { ok: false, error: "That isn't a signed transaction." };
  }
  const match = chain.matches(signed, member, chain.expected(chain.decode(prepared.prepared.transaction)));
  if (!match.ok) return { ok: false, error: match.reason.replace("the vote Thresh built", "the proposal Thresh built for you") };

  const signature = transactionSignature(signed);
  if (!signature) return { ok: false, error: "The wallet didn't sign the proposal." };
  const { transactionIndex } = prepared.prepared;
  // The signature is saved before anything is sent: whatever happens next, the row can be settled by it.
  const claimed = await deps.store.claimForCreate(row.id, { transactionIndex, proposalPda: deriveSquadsProposal(row.multisig, transactionIndex), createdBy: member, signature });
  if (!claimed) return { ok: false, error: "This suggestion is being created right now, or was just created. Reload to see it." };

  const tracked = { ok: false as const, error: `The proposal was sent but not confirmed yet (${signature}). It is tracked: check the Rules tab again in a minute.` };
  // Resets only this attempt (its signature): a failed write leaves it pending, settled later from chain.
  const reset = () => deps.store.backToSuggested(row.id, signature).catch(() => "applied" as const);
  const superseded = { ok: false as const, error: SUPERSEDED_LINE };
  const definitelyFailed = (error: unknown) => error instanceof DraftTransactionError && error.outcome === "failed";
  try {
    await chain.send(signed);
  } catch (error) {
    // Only a refusal is definite; a lost answer may have reached the network, so the row stays pending.
    if (!definitelyFailed(error)) return tracked;
    if ((await reset()) === "superseded") return superseded;
    const logs = error instanceof DraftTransactionError ? error.logs : [];
    if (!lighthouseRefused(logs)) return { ok: false, error: (error as Error).message, rebuild: true };
    console.error(lighthouseSendLog("create", transactionIndex, signed, []));
    return { ok: false, error: SAFETY_CHECK_LINE, technical: (error as Error).message, logs, rebuild: true };
  }
  try {
    await chain.confirm(signature);
  } catch (error) {
    if (!definitelyFailed(error)) return tracked;
    if ((await reset()) === "superseded") return superseded;
    return { ok: false, error: `The proposal failed on chain (${(error as Error).message}). Review again.`, rebuild: true };
  }
  // Superseded only if a settle recorded this same signature first; a failed write is settled later from chain.
  await deps.store.markCreateSubmitted(row.id, signature).catch(() => undefined);
  return { ok: true, data: { draftId: row.id, signature, explorerUrl: explorerTxUrl(signature, treasury.network), path: votePagePath(treasury.address, treasury.network, row.id) } };
}
