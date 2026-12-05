import "server-only";

import { randomBytes } from "node:crypto";

import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { TelegramRepository } from "../data/telegram-repository";
import { readBotUsername } from "../data/telegram-env";
import { linkCommand, startGroupLink } from "../domain/link-code";
import { issueLinkCode } from "./link-codes";
import { getLinkState, unlinkTreasury, type LinkState } from "./link-state";

type Target = { address: string; network: SolanaNetwork };

function repositories() {
  const db = createServerDb();
  return { treasuries: new TreasuryRepository(db), telegram: new TelegramRepository(db) };
}

export function getServerLinkState(target: Target): Promise<LinkState> {
  return getLinkState(repositories(), target);
}

export type ServerLinkCode = { code: string; deepLink: string; command: string; expiresInMs: number };

/** A fresh code and the two ways to use it; null when the treasury is not watched. */
export async function issueServerLinkCode(target: Target, issuedByWallet: string | null = null): Promise<ServerLinkCode | null> {
  const issued = await issueLinkCode({ ...repositories(), now: Date.now, random: (n) => randomBytes(n) }, target, issuedByWallet);
  if (!issued) return null;
  return {
    code: issued.code,
    deepLink: startGroupLink(readBotUsername(), issued.code),
    command: linkCommand(issued.code),
    expiresInMs: issued.expiresAt - issued.issuedAt,
  };
}

export function unlinkServerTreasury(target: Target): Promise<boolean> {
  return unlinkTreasury(repositories(), target);
}
