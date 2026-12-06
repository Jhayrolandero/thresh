import { mintGuest, ownerFromRequest } from "../application/server-auth";
import type { Owner } from "../domain/owner";
import { isJsonRequest, isSameOrigin } from "./request-guard";

export type GuestRouteDeps = {
  /** Who a request is already: the logged-in wallet, else its guest (never makes anyone). */
  owner: (request: Request) => Owner | null;
  /** A new guest and the Set-Cookie header that makes it theirs; null when there is no secret to sign it with. */
  newGuest: () => { owner: Owner; setCookie: string } | null;
};

/**
 * POST /api/guest: makes sure this browser has a guest cookie before each watch or chat message, and does nothing when it
 * already has an owner (a logged-in wallet, or a guest). The page calls it under a cross-tab lock (ensureGuest), so two tabs
 * that start at once end up with one guest, not two (the second finds the first's cookie). This site's own pages only, as JSON.
 * Never returns the id: the answer is empty.
 */
export function createGuestHandler({ owner, newGuest }: GuestRouteDeps) {
  return async function POST(request: Request): Promise<Response> {
    if (!isSameOrigin(request)) return Response.json({ error: "Send this from the Thresh site." }, { status: 403 });
    if (!isJsonRequest(request)) return Response.json({ error: "Send this from the Thresh site." }, { status: 415 });
    const headers = new Headers({ "cache-control": "no-store" });
    if (owner(request) === null) {
      const guest = newGuest();
      if (guest) headers.append("set-cookie", guest.setCookie);
    }
    return new Response(null, { status: 204, headers });
  };
}

export const handleGuest = createGuestHandler({ owner: ownerFromRequest, newGuest: mintGuest });
