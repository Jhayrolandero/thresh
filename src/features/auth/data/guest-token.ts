import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { GUEST_ID_PATTERN, GUEST_TTL_SECONDS } from "../domain/owner";

/**
 * The guest cookie's value: "g1.<guest id>.<hmac>", HMAC-SHA256 with SESSION_SECRET. The prefix differs from the
 * session's "v1", so one kind of token can never open as the other. The id is a bearer secret (whoever holds the
 * cookie owns the guest's treasuries and chats): it is never logged and never sent to the page in a body.
 */
const VERSION = "g1";

const mac = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest();

/** 128 random bits, base64url. */
export function newGuestId(random: (size: number) => Buffer = randomBytes): string {
  return random(16).toString("base64url");
}

export function sealGuest(id: string, secret: string): string {
  const body = `${VERSION}.${id}`;
  return `${body}.${mac(secret, body).toString("base64url")}`;
}

/** The guest id in a cookie value, or null when it is missing, forged or malformed. */
export function openGuest(token: string | undefined | null, secret: string): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION || !GUEST_ID_PATTERN.test(parts[1])) return null;
  const given = Buffer.from(parts[2], "base64url");
  const expected = mac(secret, `${parts[0]}.${parts[1]}`);
  return given.length === expected.length && timingSafeEqual(given, expected) ? parts[1] : null;
}

/** The guest cookie is Secure in production only: a plain-http dev server could not keep it. */
export const guestCookieSecure = (env: Record<string, string | undefined> = process.env): boolean => env.NODE_ENV === "production";

/** The cookie's attributes: httpOnly, SameSite=Lax, about a year; Secure in production (a plain-http dev server could not keep it). */
export function guestCookieOptions(secure: boolean) {
  return { httpOnly: true, secure, sameSite: "lax" as const, path: "/", maxAge: GUEST_TTL_SECONDS };
}

/** The Set-Cookie header of a guest cookie (route handlers); maxAge 0 with an empty value clears it. */
export function guestCookieHeader(name: string, value: string, secure: boolean, maxAge: number = GUEST_TTL_SECONDS): string {
  const options = { ...guestCookieOptions(secure), maxAge };
  return `${name}=${value}; Path=${options.path}; Max-Age=${options.maxAge}; HttpOnly; ${options.secure ? "Secure; " : ""}SameSite=Lax`;
}
