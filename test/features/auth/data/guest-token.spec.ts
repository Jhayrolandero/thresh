import { describe, expect, it } from "vitest";

import { guestCookieHeader, guestCookieOptions, guestCookieSecure, newGuestId, openGuest, sealGuest } from "@/features/auth/data/guest-token";
import { sealSession, openSession } from "@/features/auth/data/session-token";
import { GUEST_COOKIE, GUEST_ID_PATTERN, GUEST_TTL_SECONDS } from "@/features/auth/domain/owner";

const SECRET = "s".repeat(64);

describe("guest token", () => {
  it("a new guest id is 128 random bits (22 base64url characters), never the same twice", () => {
    const ids = new Set(Array.from({ length: 50 }, () => newGuestId()));
    expect(ids.size).toBe(50);
    for (const id of ids) expect(id).toMatch(GUEST_ID_PATTERN);
  });

  it("opens what it sealed, and only with the same secret", () => {
    const id = newGuestId();
    const token = sealGuest(id, SECRET);
    expect(openGuest(token, SECRET)).toBe(id);
    expect(openGuest(token, "o".repeat(64))).toBeNull();
  });

  it("refuses a missing, malformed, tampered or other-shaped token", () => {
    const id = newGuestId();
    const token = sealGuest(id, SECRET);
    const other = newGuestId();
    expect(openGuest(null, SECRET)).toBeNull();
    expect(openGuest("", SECRET)).toBeNull();
    expect(openGuest("garbage", SECRET)).toBeNull();
    expect(openGuest(token.replace(id, other), SECRET)).toBeNull();
    expect(openGuest(token.slice(0, -2), SECRET)).toBeNull();
    // A valid MAC over an id of the wrong shape is still not a guest.
    expect(openGuest(sealGuest("short", SECRET), SECRET)).toBeNull();
  });

  it("a session token never opens as a guest, and a guest token never opens as a session", () => {
    const guest = sealGuest(newGuestId(), SECRET);
    const session = sealSession({ wallet: "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F", walletName: null, expiresAt: Date.now() + 60_000 }, SECRET);
    expect(openSession(guest, SECRET, Date.now())).toBeNull();
    expect(openGuest(session, SECRET)).toBeNull();
  });
});

describe("guest cookie flags", () => {
  it("is httpOnly, SameSite=Lax, site-wide and lives about a year", () => {
    expect(guestCookieOptions(true)).toEqual({ httpOnly: true, secure: true, sameSite: "lax", path: "/", maxAge: GUEST_TTL_SECONDS });
    expect(GUEST_TTL_SECONDS).toBe(365 * 24 * 60 * 60);
    expect(guestCookieHeader(GUEST_COOKIE, "value", true)).toBe(`thresh_guest=value; Path=/; Max-Age=${GUEST_TTL_SECONDS}; HttpOnly; Secure; SameSite=Lax`);
  });

  it("is Secure in production only", () => {
    expect(guestCookieSecure({ NODE_ENV: "production" })).toBe(true);
    expect(guestCookieSecure({ NODE_ENV: "development" })).toBe(false);
    expect(guestCookieSecure({})).toBe(false);
    expect(guestCookieHeader(GUEST_COOKIE, "value", false)).toBe(`thresh_guest=value; Path=/; Max-Age=${GUEST_TTL_SECONDS}; HttpOnly; SameSite=Lax`);
  });

  it("clearing it is an empty value with Max-Age=0 and the same attributes", () => {
    expect(guestCookieHeader(GUEST_COOKIE, "", true, 0)).toBe("thresh_guest=; Path=/; Max-Age=0; HttpOnly; Secure; SameSite=Lax");
  });
});
