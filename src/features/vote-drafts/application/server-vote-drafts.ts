import "server-only";

import { Connection } from "@solana/web3.js";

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
import { SquadDraftRepository } from "../data/squad-draft-repository";
import { createDraftSender, createSquadsReader, proposerKeypair } from "../data/squads-chain";
import { MAINNET_READ_ONLY_LINE } from "../domain/proposer-permission";
import { isOpen, type ChatRule, type DraftOutcome, type VoteDraft } from "../domain/vote-draft";
import { brokenRuleInput } from "./broken-rule-source";
import { checkDraftAvailability, draftVote, fromStored, settlePending, type Availability, type DraftDeps, type DraftTreasury } from "./draft-vote";

export type Target = { address: string; network: SolanaNetwork };

const READ_FAILED_LINE = "Couldn't read the Squads on devnet just now, so drafting is unavailable. Try again in a moment.";

/** Real clients: devnet RPC from env, the proposer key (if set), the database. Built per call. */
function serverDeps(): DraftDeps & { store: SquadDraftRepository } {
  const db = createServerDb();
  const connection = new Connection(readSolanaRpcUrl("devnet"), "confirmed");
  const secret = readProposerSecret();
  return {
    reader: createSquadsReader(connection),
    sender: secret ? createDraftSender(connection, proposerKeypair(secret)) : null,
    store: new SquadDraftRepository(db),
    destination: readDraftDestination(),
    onStoreFailure: (draft) => console.error(`squad draft not marked submitted (stays pending): ${draft.proposalPda}`),
  };
}

const toDraftTreasury = (t: WatchedTreasury): DraftTreasury => ({ id: t.id, network: t.network, address: t.address, multisig: t.multisigAddress });

/** Whether the Rules tab offers "Draft a vote" for this treasury, and why not. Never throws. */
export async function getDraftAvailability(treasury: WatchedTreasury): Promise<Availability> {
  if (treasury.network !== "devnet") return { available: false, reason: MAINNET_READ_ONLY_LINE };
  try {
    return await checkDraftAvailability(serverDeps(), toDraftTreasury(treasury));
  } catch {
    return { available: false, reason: READ_FAILED_LINE };
  }
}

/**
 * The open votes Thresh drafted for these rules, by rule id: per rule, a
 * pending draft is settled from chain first, then the latest one on chain is
 * shown while it is still Active or Draft. Empty when none, or when chain or
 * database could not be read: the page still shows the rules.
 */
export async function getOpenDrafts(treasury: WatchedTreasury, ruleIds: string[], threshold: number): Promise<Record<string, VoteDraft>> {
  if (ruleIds.length === 0) return {};
  try {
    const deps = serverDeps();
    const rows = await deps.store.listByTreasury(treasury.id);
    const entries = await Promise.all(
      ruleIds.map(async (ruleId) => {
        const mine = rows.filter((r) => r.ruleId === ruleId);
        const pending = mine.find((r) => r.status === "pending");
        const landed = pending && deps.sender && (await settlePending(deps, deps.sender.proposer, pending)) === "landed" ? pending : null;
        const row = landed ?? mine.find((r) => r.status === "submitted");
        if (!row) return null;
        const proposal = await deps.reader.readProposal(row.multisig, row.transactionIndex);
        return proposal && isOpen(proposal.status) ? ([ruleId, fromStored(row, threshold, proposal)] as const) : null;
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
  if (target.network !== "devnet") return refused(MAINNET_READ_ONLY_LINE);
  const db = createServerDb();
  const treasury = await new TreasuryRepository(db).get(target.address, target.network);
  if (!treasury) return refused("This treasury isn't watched, so it has no rules to draft a vote for.");
  const rule = (await new RuleRepository(db).listByTreasury(treasury.id)).find((r) => r.id === ruleId);
  if (!rule) return refused("That rule no longer exists.");
  const parsed = parseCheck(rule.check);
  const snapshot = await ruleSnapshotFrom(getCachedSources(treasury.address, treasury.network), {
    needsHistory: parsed.ok && needsHistory(parsed.check),
  });
  const input = brokenRuleInput(rule, snapshot);
  if (!input.ok) return refused(input.reason);
  return draftVote(serverDeps(), toDraftTreasury(treasury), input.input);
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
