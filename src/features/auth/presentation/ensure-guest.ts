/** Where a browser asks for its guest cookie (see createGuestHandler). */
export const GUEST_API_PATH = "/api/guest";

export type EnsureGuestDeps = {
  /** The cross-tab lock (Web Locks): tabs of this site take turns. Null where the browser has none. */
  locks: { request<T>(name: string, callback: () => Promise<T>): Promise<T> } | null;
  fetch: (input: string, init: RequestInit) => Promise<Response>;
};

const LOCK = "thresh-guest";

const browser = (): EnsureGuestDeps => ({
  locks: typeof navigator !== "undefined" && "locks" in navigator ? navigator.locks : null,
  fetch: (input, init) => fetch(input, init),
});

/**
 * Before each watch or chat message: asks the server to make the visitor's guest cookie if they have none, with the call
 * inside a lock shared by every tab of this site. The first tab's call sets the cookie before it releases the lock, so the
 * second tab's call already carries it and makes nobody: two tabs that start together end up with one guest, and nothing is
 * saved under an id that the other tab's cookie then replaces.
 *
 * Asked every time, never remembered in the page: a cookie this page once saw can be gone by now (a logout or a login in
 * another tab clears it), and a page that skipped the lock on that belief would let two tabs make two guests. The call is
 * cheap (an empty answer, nothing made when the visitor already has an owner). A failed call is not an error here: the route
 * that saves still makes the guest itself as a fallback (and the visitor loses nothing but the convergence).
 */
export async function ensureGuest(deps: EnsureGuestDeps = browser()): Promise<void> {
  const call = async () => {
    await deps.fetch(GUEST_API_PATH, { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  };
  try {
    await (deps.locks ? deps.locks.request(LOCK, call) : call());
  } catch {
    // The saving route makes the guest itself.
  }
}
