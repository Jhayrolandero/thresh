import { describe, expect, it } from "vitest";

import { isAdminCookie } from "@/features/ops/application/admin-request";
import { sealSession } from "@/features/auth/data/session-token";

const SECRET = "x".repeat(40);
const MAYA = "H4kPmaya111111111111111111111111111111v9Xe";
const SAM = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
const NOW = Date.UTC(2026, 11, 5, 12);
const cookieOf = (wallet: string, expiresAt = NOW + 60_000, secret = SECRET) => sealSession({ wallet, walletName: null, expiresAt }, secret);
const env = (adminWallets: string | undefined, sessionSecret: string | null = SECRET) => ({ sessionSecret, adminWallets });

describe("isAdminCookie (what the proxy checks)", () => {
  it("is true for a good session of a listed wallet", () => {
    expect(isAdminCookie(cookieOf(MAYA), env(`${SAM},${MAYA}`), NOW)).toBe(true);
  });
  it("is false for an unlisted wallet, an empty list, no cookie, a forged or expired cookie, or no session secret", () => {
    expect(isAdminCookie(cookieOf(SAM), env(MAYA), NOW)).toBe(false);
    expect(isAdminCookie(cookieOf(MAYA), env(undefined), NOW)).toBe(false);
    expect(isAdminCookie(undefined, env(MAYA), NOW)).toBe(false);
    expect(isAdminCookie(cookieOf(MAYA, NOW + 60_000, "y".repeat(40)), env(MAYA), NOW)).toBe(false);
    expect(isAdminCookie(cookieOf(MAYA, NOW - 1000), env(MAYA), NOW)).toBe(false);
    expect(isAdminCookie(cookieOf(MAYA), env(MAYA, null), NOW)).toBe(false);
  });
});
