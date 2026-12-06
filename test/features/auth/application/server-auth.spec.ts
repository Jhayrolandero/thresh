import { afterEach, describe, expect, it, vi } from "vitest";

import { guestOwner, walletOwner } from "@/features/auth/domain/owner";
import { guestIdFromRequest, mintGuest, ownerFromRequest } from "@/features/auth/application/server-auth";
import { sealSession } from "@/features/auth/data/session-token";
import { sealGuest } from "@/features/auth/data/guest-token";

const SECRET = "s".repeat(64);
const WALLET = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";

/** A request carrying these cookies: the real cookie parsing, over the real signing. */
const requestWith = (...cookies: string[]) => new Request("http://localhost/api/side-chat", { headers: cookies.length ? { cookie: cookies.join("; ") } : {} });
/** The "name=value" of a Set-Cookie header, as a browser sends it back. */
const sent = (setCookie: string) => setCookie.split(";")[0];
const sessionCookie = () => `thresh_session=${sealSession({ wallet: WALLET, walletName: null, expiresAt: Date.now() + 60_000 }, SECRET)}`;

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("who a request is (the real cookies, signed with SESSION_SECRET)", () => {
  it("a guest the server made is the same guest when its cookie comes back", () => {
    vi.stubEnv("SESSION_SECRET", SECRET);
    const guest = mintGuest()!;
    expect(guest.setCookie).toMatch(/^thresh_guest=g1\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]+; Path=\/; Max-Age=31536000; HttpOnly; (Secure; )?SameSite=Lax$/);
    expect(ownerFromRequest(requestWith(sent(guest.setCookie)))).toEqual(guest.owner);
    expect(guest.owner.kind).toBe("guest");
    expect(ownerFromRequest(requestWith(sent(guest.setCookie)))).toEqual(guestOwner(guest.owner.id));
  });

  it("two guests are two owners", () => {
    vi.stubEnv("SESSION_SECRET", SECRET);
    expect(mintGuest()!.owner.id).not.toBe(mintGuest()!.owner.id);
  });

  it("a logged-in wallet wins over a guest cookie", () => {
    vi.stubEnv("SESSION_SECRET", SECRET);
    const guest = mintGuest()!;
    expect(ownerFromRequest(requestWith(sessionCookie(), sent(guest.setCookie)))).toEqual(walletOwner(WALLET));
    expect(ownerFromRequest(requestWith(sessionCookie()))).toEqual(walletOwner(WALLET));
  });

  it("no cookie, or a forged or foreign one, is nobody", () => {
    vi.stubEnv("SESSION_SECRET", SECRET);
    expect(ownerFromRequest(requestWith())).toBeNull();
    expect(ownerFromRequest(requestWith("thresh_guest=g1.AAAAAAAAAAAAAAAAAAAAAA.forged"))).toBeNull();
    expect(ownerFromRequest(requestWith(`thresh_guest=${sealGuest("AAAAAAAAAAAAAAAAAAAAAA", "o".repeat(64))}`))).toBeNull();
    expect(guestIdFromRequest(requestWith("thresh_guest=nonsense"))).toBeNull();
  });

  it("with no SESSION_SECRET no guest can be made and no cookie is trusted", () => {
    vi.stubEnv("SESSION_SECRET", "");
    expect(mintGuest()).toBeNull();
    expect(ownerFromRequest(requestWith(`thresh_guest=${sealGuest("AAAAAAAAAAAAAAAAAAAAAA", SECRET)}`, sessionCookie()))).toBeNull();
  });
});
