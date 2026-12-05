/**
 * Sign in with a Solana wallet (user decision, 2026-12-04): the server issues a one-use nonce, the
 * wallet signs a plain message built from it, the server checks the ed25519 signature and sets a
 * session cookie. No transaction, nothing moves.
 */

/** How long a nonce can be signed and sent back. */
export const LOGIN_NONCE_TTL_MS = 5 * 60_000;

/** The session cookie's lifetime (user decision: 7 days). */
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

export const SESSION_COOKIE = "thresh_session";
/** The nonce a browser asked for, so only that browser can finish the sign-in (login CSRF). */
export const LOGIN_NONCE_COOKIE = "thresh_login_nonce";

/** A wallet app's name as shown in "Signed in with …": display only, never trusted for anything. */
export const WALLET_NAME_MAX = 40;

export type LoginChallenge = { nonce: string; issuedAt: Date; domain: string };

/** The exact text the wallet signs (brief: "Log in to Thresh: <nonce> <issued at> <domain>"). The server rebuilds it from its own record. */
export function loginMessage({ nonce, issuedAt, domain }: LoginChallenge): string {
  return `Log in to Thresh: ${nonce} ${issuedAt.toISOString()} ${domain}`;
}

/** Who is logged in: the wallet that signed, and the app it signed with (for display). */
export type Session = { wallet: string; walletName: string | null; expiresAt: number };

/** Keeps a wallet app's name printable and short; null when nothing usable is left. */
export function cleanWalletName(name: unknown): string | null {
  if (typeof name !== "string") return null;
  const clean = name.replace(/[^\p{L}\p{N} ._-]/gu, "").trim().slice(0, WALLET_NAME_MAX);
  return clean || null;
}
