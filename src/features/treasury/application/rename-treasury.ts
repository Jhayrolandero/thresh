import type { TreasuryRepository } from "../data/db/treasury-repository";
import type { SolanaNetwork } from "../domain/solana-account";
import type { WatchedTreasury } from "../domain/watched-treasury";
import { defaultLabel, fallbackLabel, parseLabel } from "../domain/treasury-label";
import { publicTreasuryName } from "../domain/public-treasuries";
import { squadsVaultIndex } from "../data/solana/squads";
import { rowsAt } from "@/features/auth/domain/edit-rights";

/** A name that cannot be saved as sent: its message is safe to show. */
export class LabelInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LabelInputError";
  }
}

export const LABEL_RULE_TEXT = "A name needs 1 to 60 characters.";

type Deps = { treasuries: Pick<TreasuryRepository, "setLabel"> };

/** Renames one watched treasury (the page's inline edit). The name is checked again here: the page could send anything. */
export async function renameTreasury(deps: Deps, target: { address: string; network: SolanaNetwork }, raw: unknown): Promise<WatchedTreasury> {
  const label = parseLabel(raw);
  if (label === null) throw new LabelInputError(LABEL_RULE_TEXT);
  const row = await deps.treasuries.setLabel(target.address, target.network, label);
  if (!row) throw new LabelInputError("This treasury is not watched yet.");
  return row;
}

/** What the chat's rename did: the networks renamed, or that nothing is watched at the address. */
export type RenameOutcome = { status: "renamed"; label: string; networks: SolanaNetwork[] } | { status: "not_watched" };

/**
 * Renames every treasury watched at an address (its vault, or the multisig that owns it; one
 * per network): the chat has no network to choose from.
 */
export async function renameWatchedAt(
  deps: { treasuries: Pick<TreasuryRepository, "listWatchedAt" | "setLabel"> },
  address: string,
  raw: unknown,
): Promise<RenameOutcome> {
  const label = parseLabel(raw);
  if (label === null) throw new LabelInputError(LABEL_RULE_TEXT);
  // Only rows that really belong to the address: a stored multisig must derive (a forged link renames nothing).
  const watched = rowsAt(address, await deps.treasuries.listWatchedAt(address), squadsVaultIndex);
  if (watched.length === 0) return { status: "not_watched" };
  await Promise.all(watched.map((t) => deps.treasuries.setLabel(t.address, t.network, label)));
  return { status: "renamed", label, networks: watched.map((t) => t.network) };
}

/**
 * Rows that still carry the generic "Treasury <short>" label (or none) although the address is a
 * known public treasury, with the name they should have. Pure: the caller writes them.
 */
export function knownLabelUpdates(rows: readonly WatchedTreasury[]): { row: WatchedTreasury; label: string }[] {
  return rows.flatMap((row) => {
    const known = publicTreasuryName(row.address);
    const generic = row.label === null || row.label === fallbackLabel(row.address);
    return known && generic ? [{ row, label: defaultLabel(row.address) }] : [];
  });
}

/**
 * One-off, idempotent backfill: gives known public treasuries their name where the label is still
 * the default. Returns the rows as they are after it. A second run finds nothing to change.
 */
export async function backfillKnownLabels(deps: Deps, rows: readonly WatchedTreasury[]): Promise<WatchedTreasury[]> {
  const updates = knownLabelUpdates(rows);
  if (updates.length === 0) return [...rows];
  await Promise.all(updates.map(({ row, label }) => deps.treasuries.setLabel(row.address, row.network, label)));
  const renamed = new Map(updates.map(({ row, label }) => [row.id, label]));
  return rows.map((row) => (renamed.has(row.id) ? { ...row, label: renamed.get(row.id)! } : row));
}
