import "server-only";

import { createServerDb } from "../data/db/server-db";
import { TreasuryRepository } from "../data/db/treasury-repository";
import type { SolanaNetwork } from "../domain/solana-account";
import { renameTreasury, renameWatchedAt, type RenameOutcome } from "./rename-treasury";

function repositories() {
  return { treasuries: new TreasuryRepository(createServerDb()) };
}

/** The page's rename: one treasury (address and network). */
export async function renameServerTreasury(target: { address: string; network: SolanaNetwork }, label: unknown): Promise<string> {
  return (await renameTreasury(repositories(), target, label)).label ?? "";
}

/** The chat's rename: every treasury watched at an address the user wrote. */
export function renameServerTreasuriesAt(address: string, label: unknown): Promise<RenameOutcome> {
  return renameWatchedAt(repositories(), address, label);
}
