import { describe, expect, it } from "vitest";

import { guestOwner, walletOwner, type Owner } from "@/features/auth/domain/owner";
import { createGuestHandler } from "@/features/auth/presentation/guest-route";

const COOKIE = "thresh_guest=g1.minted; Path=/; HttpOnly; SameSite=Lax";
const post = (init: { origin?: string | null; contentType?: string; owner?: string } = {}) => {
  const headers = new Headers({ host: "thresh.example" });
  if (init.origin !== null) headers.set("origin", init.origin ?? "https://thresh.example");
  headers.set("content-type", init.contentType ?? "application/json");
  if (init.owner) headers.set("x-owner", init.owner);
  return new Request("https://thresh.example/api/guest", { method: "POST", headers, body: "{}" });
};

function handler(minted: string[] = []) {
  const owner = (request: Request): Owner | null => {
    const header = request.headers.get("x-owner");
    return header === "wallet" ? walletOwner("EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F") : header === "guest" ? guestOwner("AAAAAAAAAAAAAAAAAAAAAA") : null;
  };
  return createGuestHandler({
    owner,
    newGuest: () => {
      minted.push("guest");
      return { owner: guestOwner("BBBBBBBBBBBBBBBBBBBBBB"), setCookie: COOKIE };
    },
  });
}

describe("POST /api/guest", () => {
  it("makes a guest for a browser with no owner, sets the cookie, and returns no body (the id is never in an answer)", async () => {
    const res = await handler()(post());
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toBe(COOKIE);
    expect(await res.text()).toBe("");
  });

  it("makes nobody for a browser that already has an owner (a guest cookie, or a logged-in wallet): two tabs end up with one guest", async () => {
    const minted: string[] = [];
    const h = handler(minted);
    for (const owner of ["guest", "wallet"]) {
      const res = await h(post({ owner }));
      expect(res.status).toBe(204);
      expect(res.headers.get("set-cookie")).toBeNull();
    }
    expect(minted).toEqual([]);
  });

  it("refuses a foreign or missing Origin and a body that is not JSON, and makes nobody", async () => {
    const minted: string[] = [];
    const h = handler(minted);
    expect((await h(post({ origin: "https://evil.example" }))).status).toBe(403);
    expect((await h(post({ origin: null }))).status).toBe(403);
    expect((await h(post({ contentType: "text/plain" }))).status).toBe(415);
    expect(minted).toEqual([]);
  });

  it("does nothing when there is no secret to sign a guest with", async () => {
    const res = await createGuestHandler({ owner: () => null, newGuest: () => null })(post());
    expect(res.status).toBe(204);
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});
