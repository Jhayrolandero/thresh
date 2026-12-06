import "server-only";

import { Connection, PublicKey } from "@solana/web3.js";

import { getServerTreasuryRules } from "@/features/rules/application/server-rules";
import { ruleSnapshotFrom } from "@/features/rules/application/rule-snapshot";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { needsHistory, parseCheck } from "@/features/rules/domain/check";
import { getCachedSources } from "@/features/treasury/application/server-dashboard";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { readDraftDestination, readProposerSecret } from "../data/draft-env";
import { createJupiterClient } from "../data/jupiter-client";
import { SquadDraftRepository } from "../data/squad-draft-repository";
import { createDraftSender, createSquadsReader, proposerKeypair, simulateVaultMessage } from "../data/squads-chain";
import { noKeyReason } from "../domain/proposer-permission";
import { isOpen, type ChatRule, type DraftOutcome, type VoteDraft } from "../domain/vote-draft";
import { suggestsInstead, toVoteSuggestion, type VoteSuggestion } from "../domain/vote-suggestion";
import { brokenRuleInput } from "./broken-rule-source";
import { checkDraftAvailability, draftVote, fromStored, settlePending, type DraftDeps, type DraftTreasury } from "./draft-vote";
import { holdingsView } from "./holdings-view";
import { readVoteStatus, type VoteStatusResult } from "./vote-status";
import { votersOf } from "../domain/vote-rights";

export type Target = { address: string; network: SolanaNetwork };

const readFailedLine = (network: SolanaNetwork) => `Couldn't read the Squads on ${network} just now, so drafting is unavailable. Try again in a moment.`;

/**
 * Real clients for one network: its RPC from env, its proposer key (if set;
 * the key is picked by network in draft-env.ts), Jupiter on mainnet, the
 * database. Built per call.
 */
function serverDeps(network: SolanaNetwork): DraftDeps & { store: SquadDraftRepository } {
  const db = createServerDb();
  const connection = new Connection(readSolanaRpcUrl(network), "confirmed");
  const secret = readProposerSecret(network);
  const proposer = secret ? proposerKeypair(secret) : null;
  return {
    reader: createSquadsReader(connection),
    sender: proposer ? createDraftSender(connection, proposer, { network }) : null,
    store: new SquadDraftRepository(db),
    destination: readDraftDestination(),
    jupiter: network === "mainnet" ? createJupiterClient({ fetch }) : null,
    // Thresh's funded key pays the simulated fee; the vault stays the signer of its own instructions.
    simulateVault: proposer ? (plan) => simulateVaultMessage(connection, plan, proposer.publicKey) : undefined,
    // A suggestion's simulation: a funded member of the Squad stands in as fee payer (never a Thresh key).
    simulateVaultAs: (plan, feePayer) => simulateVaultMessage(connection, plan, new PublicKey(feePayer)),
    onStoreFailure: (draft) => console.error(`squad draft not marked submitted (stays pending): ${draft.proposalPda}`),
  };
}

/**
 * The refusal for drafting a vote on this network when this server has no proposer key for it (the same key read
 * serverDeps sends with); null when it has one. The chat and the picker refuse with it before anything is posted.
 * Mainnet never refuses here: without a key Thresh suggests the vote instead (Level 1), and draftVote decides.
 */
export function voteRefusalFor(network: SolanaNetwork): string | null {
  return network === "mainnet" || readProposerSecret(network) ? null : noKeyReason(network);
}

const toDraftTreasury = (t: WatchedTreasury): DraftTreasury => ({ id: t.id, network: t.network, address: t.address, multisig: t.multisigAddress });

/** Whether the Rules tab offers "Draft a vote": Thresh drafts it ("draft"), or suggests it for a member to create ("suggest", Level 1). */
export type DraftingAvailability = { available: true; threshold: number; voters: number; mode: "draft" | "suggest" } | { available: false; reason: string };

/** Whether the Rules tab offers "Draft a vote" for this treasury (devnet or mainnet), and why not. Never throws. */
export async function getDraftAvailability(treasury: WatchedTreasury): Promise<DraftingAvailability> {
  try {
    const deps = serverDeps(treasury.network);
    const availability = await checkDraftAvailability(deps, toDraftTreasury(treasury));
    if (availability.available) return { available: true, threshold: availability.threshold, voters: availability.voters, mode: "draft" };
    if (!suggestsInstead(availability.code, treasury.network) || !treasury.multisigAddress) return { available: false, reason: availability.reason };
    const state = await deps.reader.readMultisig(treasury.multisigAddress);
    return state ? { available: true, threshold: state.threshold, voters: votersOf(state.members), mode: "suggest" } : { available: false, reason: availability.reason };
  } catch {
    return { available: false, reason: readFailedLine(treasury.network) };
  }
}

/** The open suggestions for these rules (nothing on chain yet), by rule id. Empty when none or when the database could not be read. */
export async function getOpenSuggestions(treasury: WatchedTreasury, ruleIds: string[]): Promise<Record<string, VoteSuggestion>> {
  if (ruleIds.length === 0) return {};
  try {
    const rows = await new SquadDraftRepository(createServerDb()).openSuggestions(treasury.id);
    return Object.fromEntries(rows.filter((r) => ruleIds.includes(r.ruleId)).map((r) => [r.ruleId, toVoteSuggestion(r, treasury)]));
  } catch {
    return {};
  }
}

/**
 * The open votes Thresh drafted for these rules, by rule id: per rule, a
 * pending draft is settled from chain first, then the latest one on chain is
 * shown while it is still Active or Draft. Empty when none, or when chain or
 * database could not be read: the page still shows the rules.
 */
export async function getOpenDrafts(treasury: WatchedTreasury, ruleIds: string[], threshold: number, voters: number): Promise<Record<string, VoteDraft>> {
  if (ruleIds.length === 0) return {};
  try {
    const deps = serverDeps(treasury.network);
    const rows = await deps.store.listByTreasury(treasury.id);
    const entries = await Promise.all(
      ruleIds.map(async (ruleId) => {
        const mine = rows.filter((r) => r.ruleId === ruleId);
        const pending = mine.find((r) => r.status === "pending");
        // A member's create settles against the member's wallet, Thresh's draft against Thresh's key.
        const landed = pending && (pending.createdBy || deps.sender) && (await settlePending(deps, deps.sender?.proposer ?? null, pending)) === "landed" ? pending : null;
        const row = landed ?? mine.find((r) => r.status === "submitted");
        if (!row) return null;
        const proposal = await deps.reader.readProposal(row.multisig, row.transactionIndex);
        if (!proposal || !isOpen(proposal.status)) return null;
        const memo = await deps.reader.vaultMemo(row.multisig, row.transactionIndex).catch(() => null);
        return [ruleId, fromStored(row, { threshold, voters, proposal, network: treasury.network, vault: treasury.address, memo })] as const;
      }),
    );
    return Object.fromEntries(entries.filter((e) => e !== null));
  } catch {
    return {};
  }
}

/** A draft refused before anything was sent: the reason is safe to show. */
const refused = (reason: string): DraftOutcome => ({ status: "refused", reason });

/**
 * "Draft a vote" for one rule of a watched treasury: the rule is checked now
 * on the same data as the Rules tab, and only a broken one gets a vote.
 */
export async function draftVoteForRule(target: Target, ruleId: string): Promise<DraftOutcome> {
  const db = createServerDb();
  const treasury = await new TreasuryRepository(db).get(target.address, target.network);
  if (!treasury) return refused("This treasury isn't watched, so it has no rules to draft a vote for.");
  const rule = (await new RuleRepository(db).listByTreasury(treasury.id)).find((r) => r.id === ruleId);
  if (!rule) return refused("That rule no longer exists.");
  const parsed = parseCheck(rule.check);
  const sources = getCachedSources(treasury.address, treasury.network);
  const snapshot = await ruleSnapshotFrom(sources, { needsHistory: parsed.ok && needsHistory(parsed.check) });
  const input = brokenRuleInput(rule, snapshot);
  if (!input.ok) return refused(input.reason);
  // Mainnet sizes the swap on the same balances the rule was checked on.
  const holdings = treasury.network === "mainnet" ? await sources.holdings.then((h) => holdingsView(h, treasury.network)).catch(() => null) : null;
  return draftVote(serverDeps(treasury.network), toDraftTreasury(treasury), input.input, holdings);
}

/**
 * The votes Thresh drafted for a watched treasury, read from chain now (reader only: no proposer key, no
 * writes). Null when the treasury is not watched.
 */
export async function listVoteStatus(target: Target): Promise<VoteStatusResult | null> {
  const db = createServerDb();
  const treasury = await new TreasuryRepository(db).get(target.address, target.network);
  if (!treasury) return null;
  const drafts = new SquadDraftRepository(db);
  const rules = new RuleRepository(db);
  const connection = new Connection(readSolanaRpcUrl(treasury.network), "confirmed");
  return readVoteStatus(
    { reader: createSquadsReader(connection), drafts: (id) => drafts.listByTreasury(id), rules: (id) => rules.listByTreasury(id) },
    treasury,
  );
}

/**
 * The rules of every watched treasury at an address the user wrote (the
 * vault itself, or the multisig that owns it), checked now.
 */
export async function listRulesAt(address: string): Promise<ChatRule[]> {
  const watched = (await new TreasuryRepository(createServerDb()).list()).filter((t) => t.address === address || t.multisigAddress === address);
  const lists = await Promise.all(
    watched.map(async (t) => {
      const target = { address: t.address, network: t.network };
      const rules = await getServerTreasuryRules(target);
      return (rules?.rows ?? []).map((row): ChatRule => ({ id: row.id, text: row.text, status: row.result?.status ?? "off", now: row.result?.now ?? null, treasury: target }));
    }),
  );
  return lists.flat();
}
