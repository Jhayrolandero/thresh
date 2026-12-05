import { and, eq, gt, isNull, lte, or, isNotNull } from "drizzle-orm";

import { loginNonces } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { LoginChallenge } from "../domain/login";

/** Sign-in nonces. Statements are single and atomic: the Neon HTTP driver has no transactions. */
export class LoginNonceRepository {
  constructor(private readonly db: TreasuryDb) {}

  /** Stores a fresh nonce, first sweeping the used and expired ones so the table stays small. */
  async issue(challenge: LoginChallenge & { expiresAt: Date }): Promise<void> {
    await this.db.delete(loginNonces).where(or(isNotNull(loginNonces.usedAt), lte(loginNonces.expiresAt, challenge.issuedAt)));
    await this.db.insert(loginNonces).values(challenge);
  }

  /**
   * Uses a nonce once: its challenge, or null when it is unknown, used or expired. One statement,
   * so two requests with the same signature cannot both log in.
   */
  async claim(nonce: string, now: Date): Promise<LoginChallenge | null> {
    const [row] = await this.db
      .update(loginNonces)
      .set({ usedAt: now })
      .where(and(eq(loginNonces.nonce, nonce), isNull(loginNonces.usedAt), gt(loginNonces.expiresAt, now)))
      .returning({ nonce: loginNonces.nonce, issuedAt: loginNonces.issuedAt, domain: loginNonces.domain });
    return row ?? null;
  }
}
