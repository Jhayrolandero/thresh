export type CarryOverDeps = {
  watchers: { adoptGuest(guestId: string, wallet: string): Promise<void> };
  chats: { adoptGuest(guestId: string, wallet: string): Promise<void> };
};

/**
 * Login: what the guest watched and chatted becomes the wallet's (user decision, 2026-12-06). Each move is one statement, and
 * a move that already happened is not repeated by the next, so a login that fails halfway is finished by the next one.
 * Returns whether everything moved; never throws (a login does not fail for this, and nothing is logged: a driver error can carry hosts).
 */
export async function carryGuestOver(deps: CarryOverDeps, guestId: string, wallet: string): Promise<boolean> {
  try {
    await deps.watchers.adoptGuest(guestId, wallet);
    await deps.chats.adoptGuest(guestId, wallet);
    return true;
  } catch {
    return false;
  }
}
