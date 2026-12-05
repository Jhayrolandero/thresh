import { openSession } from "@/features/auth/data/session-token";

import { isAdminWallet } from "../domain/admin-wallets";

/**
 * Whether a session cookie value belongs to an operator: the same checks as requireAdmin (a valid,
 * unexpired signature, then a wallet exactly in ADMIN_WALLETS), for the proxy, which has no request
 * context to read cookies from.
 */
export function isAdminCookie(cookie: string | undefined, env: { sessionSecret: string | null; adminWallets: string | undefined }, nowMs: number): boolean {
  if (!env.sessionSecret) return false;
  const session = openSession(cookie, env.sessionSecret, nowMs);
  return session !== null && isAdminWallet(session.wallet, env.adminWallets);
}
