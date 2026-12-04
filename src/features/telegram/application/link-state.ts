import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { TelegramRepository } from "../data/telegram-repository";

/** What the Alerts tab's banner shows. */
export type LinkState =
  | { status: "unwatched" }
  | { status: "unlinked" }
  | { status: "linked"; chatTitle: string };

export type LinkStateDeps = {
  treasuries: Pick<TreasuryRepository, "get">;
  telegram: Pick<TelegramRepository, "findByTreasury" | "unlink">;
};

export async function getLinkState(deps: LinkStateDeps, target: { address: string; network: SolanaNetwork }): Promise<LinkState> {
  const treasury = await deps.treasuries.get(target.address, target.network);
  if (!treasury) return { status: "unwatched" };
  const link = await deps.telegram.findByTreasury(treasury.id);
  return link ? { status: "linked", chatTitle: link.chatTitle } : { status: "unlinked" };
}

/** Unlinks a watched treasury's group; false when there was nothing to unlink. */
export async function unlinkTreasury(deps: LinkStateDeps, target: { address: string; network: SolanaNetwork }): Promise<boolean> {
  const treasury = await deps.treasuries.get(target.address, target.network);
  return treasury ? deps.telegram.unlink(treasury.id) : false;
}
