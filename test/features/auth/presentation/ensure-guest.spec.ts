import { describe, expect, it } from "vitest";

import { ensureGuest, type EnsureGuestDeps } from "@/features/auth/presentation/ensure-guest";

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
  /** A watch or chat message: the saving route makes a guest itself when the request carries none (the fallback). The id it saves under. */
  const save = async (): Promise<string> => {
    const carried = jar.guest;
    await new Promise((resolve) => setTimeout(resolve, 5));
    if (carried !== null) return carried;
    minted += 1;
    jar.guest = `guest-${minted}`;
    return jar.guest;
  };
  return { jar, fetch, locks, save, minted: () => minted };
}

/** One tab: before each save it asks for its guest (ensureGuest), as the watch button, the rule picker and the side chat do. */
const tab = (w: ReturnType<typeof world>) => async () => {
  await ensureGuest({ locks: w.locks, fetch: w.fetch });
  return w.save();
};

describe("ensureGuest (two tabs that start together)", () => {
  it("without the lock, two tabs that both have no cookie make two guests: the first one's saves would be orphaned", async () => {
    const w = world();
    await Promise.all([ensureGuest({ locks: null, fetch: w.fetch }), ensureGuest({ locks: null, fetch: w.fetch })]);
    expect(w.minted()).toBe(2);
  });

  it("under the shared lock, the second tab finds the first tab's cookie: one guest", async () => {
    const w = world();
    await Promise.all([ensureGuest({ locks: w.locks, fetch: w.fetch }), ensureGuest({ locks: w.locks, fetch: w.fetch })]);
    expect(w.minted()).toBe(1);
    expect(w.jar.guest).toBe("guest-1");
  });

  it("two tabs that both had a guest, after a logout in another tab: their next saves converge on one new guest", async () => {
    const w = world();
    const [a, b] = [tab(w), tab(w)];
    expect(await Promise.all([a(), b()])).toEqual(["guest-1", "guest-1"]);
    w.jar.guest = null; // Log out in a third tab: the cookie is gone, and neither tab was told.
    const [savedByA, savedByB] = await Promise.all([a(), b()]);
    expect(savedByA).toBe("guest-2");
    expect(savedByB).toBe("guest-2");
    expect(w.jar.guest).toBe("guest-2");
    expect(w.minted()).toBe(2);
  });

  it("asks under the lock before every save, never from a belief remembered in the page", async () => {
    const w = world();
    let calls = 0;
    const counting: EnsureGuestDeps["fetch"] = (url, init) => {
      calls += 1;
      return w.fetch(url, init);
    };
    await ensureGuest({ locks: w.locks, fetch: counting });
    await ensureGuest({ locks: w.locks, fetch: counting });
    expect(calls).toBe(2);
    expect(w.minted()).toBe(1); // the second call carried the cookie: nobody new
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
