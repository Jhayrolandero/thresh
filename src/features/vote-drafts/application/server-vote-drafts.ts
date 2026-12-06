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

import { createJupiterClient } from "../data/jupiter-client";
import { SquadDraftRepository } from "../data/squad-draft-repository";
import { readProposerAddress } from "../data/draft-env";
import { createSquadsReader, simulateVaultMessage } from "../data/squads-chain";
import { isOpen, type ChatRule, type DraftOutcome, type VoteDraft } from "../domain/vote-draft";
import { MAINNET_ONLY_LINE, toVoteSuggestion, type VoteSuggestion } from "../domain/vote-suggestion";
import { brokenRuleInput } from "./broken-rule-source";
import { checkDraftAvailability, fromStored, settlePending, suggestVote, type DraftDeps, type DraftTreasury } from "./draft-vote";
import { holdingsView } from "./holdings-view";
import { readVoteStatus, type VoteStatusResult } from "./vote-status";

export type Target = { address: string; network: SolanaNetwork };

const readFailedLine = (network: SolanaNetwork) => `Couldn't read the Squads on ${network} just now, so drafting is unavailable. Try again in a moment.`;

/**
 * Real clients for one network: its RPC from env, Jupiter on mainnet, the database. Built per call. No proposer key
 * is read: Thresh creates nothing on chain, a member creates every proposal with their own wallet. Thresh's address
 * (derived, identity only) is passed to settle old drafts its wallet created.
 */
function serverDeps(network: SolanaNetwork): DraftDeps & { store: SquadDraftRepository } {
  const connection = new Connection(readSolanaRpcUrl(network), "confirmed");
  return {
    reader: createSquadsReader(connection),
    store: new SquadDraftRepository(createServerDb()),
    // Thresh's address, only to recognise drafts its wallet created before it stopped creating proposals.
    legacyProposer: readProposerAddress(network),
    jupiter: network === "mainnet" ? createJupiterClient({ fetch }) : null,
    // A suggestion's simulation: a funded member of the Squad stands in as fee payer (never a Thresh key).
    simulateVaultAs: (plan, feePayer) => simulateVaultMessage(connection, plan, new PublicKey(feePayer)),
  };
}

/** The refusal for drafting a vote on this network (drafting is mainnet only); null on mainnet. The chat and the picker refuse with it before anything is posted. */
export function voteRefusalFor(network: SolanaNetwork): string | null {
  return network === "mainnet" ? null : MAINNET_ONLY_LINE;
}

const toDraftTreasury = (t: WatchedTreasury): DraftTreasury => ({ id: t.id, network: t.network, address: t.address, multisig: t.multisigAddress });

/** Whether the Rules tab offers "Draft a vote" for this treasury (mainnet only), and why not. Never throws. */
export type DraftingAvailability = { available: true; threshold: number; voters: number } | { available: false; reason: string };

export async function getDraftAvailability(treasury: WatchedTreasury): Promise<DraftingAvailability> {
  try {
    const availability = await checkDraftAvailability(serverDeps(treasury.network), toDraftTreasury(treasury));
    return availability.available ? { available: true, threshold: availability.threshold, voters: availability.voters } : { available: false, reason: availability.reason };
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
        const landed = pending && (await settlePending(deps, pending)) === "landed" ? pending : null;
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
 * "Draft a vote" for one rule of a watched treasury: the rule is checked now on the same data as the Rules tab, and
 * only a broken one gets a vote. What comes back is always a suggestion (or the rule's open vote): nothing is created
 * on chain here, and mainnet only. The card's button, the Rules tab, the chat, Telegram and the watch all call this.
 */
export async function draftVoteForRule(target: Target, ruleId: string): Promise<DraftOutcome> {
  if (target.network !== "mainnet") return refused(MAINNET_ONLY_LINE);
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
  return suggestVote(serverDeps(treasury.network), toDraftTreasury(treasury), input.input, holdings);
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
