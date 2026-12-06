import "server-only";

import { Connection } from "@solana/web3.js";

import { isMember } from "@/features/auth/application/server-member";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { readSolanaRpcUrl } from "@/features/treasury/data/solana/solana-env";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { SquadDraftRepository } from "@/features/vote-drafts/data/squad-draft-repository";
import { createSquadsReader } from "@/features/vote-drafts/data/squads-chain";

import type { TransfersSource } from "../data/helius-client";
import { createServerHeliusClient } from "../data/server-client";
import { getHistoryPage, type HistoryDeps, type HistoryInput } from "./get-history";

/** Built per call, so a missing HELIUS_API_KEY is a failed transfer read (votes still show), not a crash. */
const heliusSource: TransfersSource = {
  getTransfers: (address, query) => createServerHeliusClient().getTransfers(address, query),
};

function serverHistoryDeps(network: SolanaNetwork): HistoryDeps {
  const db = createServerDb();
  const drafts = new SquadDraftRepository(db);
  const rules = new RuleRepository(db);
  return {
    isMember,
    treasuryId: async (address, net) => (await new TreasuryRepository(db).get(address, net))?.id ?? null,
    drafts: (treasuryId) => drafts.listByTreasury(treasuryId),
    rules: (treasuryId) => rules.listByTreasury(treasuryId),
    reader: createSquadsReader(new Connection(readSolanaRpcUrl(network), "confirmed")),
    // Helius' devnet host has no getTransfersByAddress (checked 2026-12-06): devnet shows votes only.
    transfers: network === "mainnet" ? heliusSource : null,
  };
}

/** A page of the treasury's history for the request's wallet; "members_only" for anyone else. */
export const readHistoryPage = (input: HistoryInput) => getHistoryPage(serverHistoryDeps(input.network), input);
