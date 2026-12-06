import { beforeEach, describe, expect, it } from "vitest";

import { ensureGuest, forgetGuest, type EnsureGuestDeps } from "@/features/auth/presentation/ensure-guest";

/** A browser and a server in one: a shared cookie jar, a server that makes a guest only for a request with none, and a lock tabs share. */
function world() {
  const jar = { guest: null as string | null };
  let minted = 0;
  const fetch: EnsureGuestDeps["fetch"] = async (_url, init) => {
    const carried = jar.guest; // the cookie the request goes out with
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (init.method !== "POST") throw new Error("unexpected");
    if (carried === null) {
      minted += 1;
      jar.guest = `guest-${minted}`; // Set-Cookie of the response: the last one to arrive wins
    }
    return new Response(null, { status: 204 });
  };
  let tail: Promise<unknown> = Promise.resolve();
  const locks: NonNullable<EnsureGuestDeps["locks"]> = {
    request: (_name, callback) => {
      const run = tail.then(callback);
      tail = run.catch(() => undefined);
      return run;
    },
  };
  return { jar, fetch, locks, minted: () => minted };
}

beforeEach(() => forgetGuest());

describe("ensureGuest (two tabs that start together)", () => {
  it("without the lock, two tabs that both have no cookie make two guests: the first one's saves would be orphaned", async () => {
    const w = world();
    await Promise.all([ensureGuest({ locks: null, fetch: w.fetch }), (forgetGuest(), ensureGuest({ locks: null, fetch: w.fetch }))]);
    expect(w.minted()).toBe(2);
  });

  it("under the shared lock, the second tab finds the first tab's cookie: one guest", async () => {
    const w = world();
    await Promise.all([ensureGuest({ locks: w.locks, fetch: w.fetch }), (forgetGuest(), ensureGuest({ locks: w.locks, fetch: w.fetch }))]);
    expect(w.minted()).toBe(1);
    expect(w.jar.guest).toBe("guest-1");
  });

  it("asks once per page, and again after somebody logs in or out", async () => {
    const w = world();
    await ensureGuest({ locks: w.locks, fetch: w.fetch });
    w.jar.guest = null; // the cookie was cleared elsewhere, but this page already confirmed
    await ensureGuest({ locks: w.locks, fetch: w.fetch });
    expect(w.minted()).toBe(1);
    forgetGuest(); // announceSessionChange
    await ensureGuest({ locks: w.locks, fetch: w.fetch });
    expect(w.minted()).toBe(2);
  });

  it("a failed call is not an error (the saving route makes the guest itself) and is asked again next time", async () => {
    let calls = 0;
    const failing: EnsureGuestDeps["fetch"] = async () => {
      calls += 1;
      throw new Error("offline");
    };
    await expect(ensureGuest({ locks: null, fetch: failing })).resolves.toBeUndefined();
    await ensureGuest({ locks: null, fetch: failing });
    expect(calls).toBe(2);
  });
});
