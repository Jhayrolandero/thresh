/** What the vote panel was last rendered from: the server's state (vote page only) and the page's session count. */
export type PanelSource<S> = { initial: S | undefined; session: number };

export type PanelSync<S> = {
  /** The state to show now; null shows "Reading the vote on chain…". */
  state: S | null;
  /** Read the vote again through the server action (the session it reads may be new). */
  refetch: boolean;
  /** Drop a prepared transaction, its review and the last result: they were for another wallet. */
  resetStep: boolean;
};

type WithWallet = { vote: { wallet: string | null } };

/**
 * How the panel follows a login, a logout or new server props without a
 * reload. A session change makes whatever is shown stale (it may be another
 * wallet's rights), so it is dropped and read again; the props that arrive
 * after router.refresh() are fresh and taken as they are. Null: nothing changed.
 */
export function syncPanel<S extends WithWallet>(seen: PanelSource<S>, next: PanelSource<S>, shown: S | null): PanelSync<S> | null {
  if (seen.session !== next.session) return { state: null, refetch: true, resetStep: true };
  if (seen.initial === next.initial) return null;
  if (!next.initial) return { state: shown, refetch: true, resetStep: false };
  return { state: next.initial, refetch: false, resetStep: next.initial.vote.wallet !== (shown?.vote.wallet ?? null) };
}
