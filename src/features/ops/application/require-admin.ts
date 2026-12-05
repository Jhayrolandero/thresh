import { isAdminWallet } from "../domain/admin-wallets";

export type AdminGateDeps = {
  /** The logged-in session of this request, or null. */
  session(): Promise<{ wallet: string } | null>;
  /** The raw ADMIN_WALLETS value. */
  adminWallets(): string | undefined;
  /** Ends the request as a 404 (Next's notFound): never returns. */
  notFound(): never;
};

/**
 * The one check for the operator page and every admin action: a logged-in wallet listed in ADMIN_WALLETS.
 * Anyone else (logged out, unlisted, or no list at all) gets a 404, so the page does not say it exists.
 * Always read on the server from the session cookie: nothing the client sends is trusted.
 */
export function createRequireAdmin(deps: AdminGateDeps): () => Promise<{ wallet: string }> {
  return async () => {
    const session = await deps.session();
    if (!session || !isAdminWallet(session.wallet, deps.adminWallets())) return deps.notFound();
    return { wallet: session.wallet };
  };
}

/** Whether this request's wallet is an operator, for showing the Admin links (never throws, never 404s). */
export function createReadAdminWallet(deps: Pick<AdminGateDeps, "session" | "adminWallets">): () => Promise<string | null> {
  return async () => {
    const session = await deps.session().catch(() => null);
    return session && isAdminWallet(session.wallet, deps.adminWallets()) ? session.wallet : null;
  };
}
