import { describe, expect, it } from "vitest";

import { openSession, sealSession } from "@/features/auth/data/session-token";

const SECRET = "a".repeat(64);
const WALLET = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const NOW = Date.UTC(2026, 11, 4, 12);
const session = { wallet: WALLET, walletName: "Phantom", expiresAt: NOW + 7 * 86_400_000 };

describe("session token", () => {
  it("round-trips a session until it expires", () => {
    const token = sealSession(session, SECRET);
    expect(openSession(token, SECRET, NOW)).toEqual(session);
    expect(openSession(token, SECRET, session.expiresAt)).toBeNull();
  });

  it("refuses a token signed with another secret, or with its payload changed", () => {
    const token = sealSession(session, SECRET);
    expect(openSession(token, "b".repeat(64), NOW)).toBeNull();
    const [version, , sig] = token.split(".");
    const forged = Buffer.from(JSON.stringify({ w: "7mhcgF1DVsj5iv4CxZDgp51H6MBBwqamsH1KnqXhSRc5", n: null, exp: session.expiresAt / 1000 })).toString("base64url");
    expect(openSession(`${version}.${forged}.${sig}`, SECRET, NOW)).toBeNull();
  });

  it("refuses missing and malformed values", () => {
    for (const token of [undefined, null, "", "v1", "v1.a.b.c", "v2.e30.AAAA", "v1.!!!.AAAA"]) expect(openSession(token, SECRET, NOW)).toBeNull();
  });
});
