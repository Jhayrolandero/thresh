import type { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { LinkCodeTakenError, type TelegramRepository } from "../data/telegram-repository";
import { LINK_CODE_TTL_MS, generateLinkCode, type RandomBytes } from "../domain/link-code";

export type LinkCodeDeps = {
  treasuries: Pick<TreasuryRepository, "get">;
  telegram: Pick<TelegramRepository, "issueCode">;
  now: () => number;
  random: RandomBytes;
};

export type IssuedCode = { code: string; expiresAt: number; issuedAt: number };

/** A random code that is already taken is drawn again; this many in a row means something else is wrong. */
const MAX_DRAWS = 5;

/** A fresh code for a watched treasury; null when the treasury is not watched. */
export async function issueLinkCode(deps: LinkCodeDeps, target: { address: string; network: SolanaNetwork }, issuedByWallet: string | null = null): Promise<IssuedCode | null> {
  const treasury = await deps.treasuries.get(target.address, target.network);
  if (!treasury) return null;
  const issuedAt = deps.now();
  const expiresAt = issuedAt + LINK_CODE_TTL_MS;
  for (let draw = 0; draw < MAX_DRAWS; draw += 1) {
    const code = generateLinkCode(deps.random);
    try {
      await deps.telegram.issueCode({ treasuryId: treasury.id, code, expiresAt: new Date(expiresAt), now: new Date(issuedAt), issuedByWallet });
      return { code, expiresAt, issuedAt };
    } catch (error) {
      if (!(error instanceof LinkCodeTakenError)) throw error;
    }
  }
  throw new Error("could not draw an unused link code");
}
