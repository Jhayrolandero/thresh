import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { LOGIN_NONCE_TTL_MS, SESSION_TTL_SECONDS, cleanWalletName, loginMessage, type LoginChallenge, type Session } from "../domain/login";

export type LoginDeps = {
  nonces: {
    issue(challenge: LoginChallenge & { expiresAt: Date }): Promise<void>;
    claim(nonce: string, now: Date): Promise<LoginChallenge | null>;
  };
  /** ed25519 check of a message signed by a Solana address. */
  verify(address: string, message: string, signature: Uint8Array): boolean;
  /** A fresh, unguessable nonce. */
  randomNonce(): string;
  now(): number;
};

export const LOGIN_EXPIRED_LINE = "That sign-in expired or was already used. Try again.";
export const LOGIN_BAD_SIGNATURE_LINE = "That signature doesn't match the wallet. Try again.";

/** Step 1: a one-use nonce and the message the wallet signs for it. */
export async function startLogin(deps: LoginDeps, domain: string): Promise<{ nonce: string; message: string }> {
  const issuedAt = new Date(deps.now());
  const challenge = { nonce: deps.randomNonce(), issuedAt, domain };
  await deps.nonces.issue({ ...challenge, expiresAt: new Date(issuedAt.getTime() + LOGIN_NONCE_TTL_MS) });
  return { nonce: challenge.nonce, message: loginMessage(challenge) };
}

export type FinishLoginInput = { nonce: string; address: string; signature: Uint8Array; walletName?: unknown };

/**
 * Step 2: the nonce is claimed (once, before it expires), the message is rebuilt from the server's
 * own record (never taken from the page) and the signature is checked against the address. A
 * claimed nonce stays used even when the signature is wrong: a retry starts over.
 */
export async function finishLogin(deps: LoginDeps, input: FinishLoginInput): Promise<{ ok: true; session: Session } | { ok: false; error: string }> {
  if (!isSolanaAddress(input.address)) return { ok: false, error: LOGIN_BAD_SIGNATURE_LINE };
  const now = deps.now();
  const challenge = await deps.nonces.claim(input.nonce, new Date(now));
  if (!challenge) return { ok: false, error: LOGIN_EXPIRED_LINE };
  if (!deps.verify(input.address, loginMessage(challenge), input.signature)) return { ok: false, error: LOGIN_BAD_SIGNATURE_LINE };
  return { ok: true, session: { wallet: input.address, walletName: cleanWalletName(input.walletName), expiresAt: now + SESSION_TTL_SECONDS * 1000 } };
}
