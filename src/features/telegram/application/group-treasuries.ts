import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import type { TelegramRepository } from "../data/telegram-repository";

/** The treasuries a group follows, the one linked first first. */
export async function groupTreasuries(
  telegram: Pick<TelegramRepository, "listByChat">,
  treasuries: Pick<TreasuryRepository, "getById">,
  chatId: number,
): Promise<WatchedTreasury[]> {
  const links = await telegram.listByChat(chatId);
  const found = await Promise.all(links.map((l) => treasuries.getById(l.treasuryId)));
  return found.filter((t): t is WatchedTreasury => t !== null);
}
