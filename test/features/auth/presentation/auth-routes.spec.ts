import { generateKeyPairSync, sign } from "node:crypto";

import { describe, expect, it } from "vitest";

import type { LoginDeps } from "@/features/auth/application/wallet-login";
import { verifyWalletSignature } from "@/features/auth/data/wallet-signature";
import type { LoginChallenge } from "@/features/auth/domain/login";
import { sealGuest } from "@/features/auth/data/guest-token";
import { createAuthHandlers } from "@/features/auth/presentation/auth-routes";
import { encodeBase58 } from "@/features/treasury/domain/base58";

const SITE = "thresh.example";
const SECRET = "s".repeat(64);

function keypair() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const address = encodeBase58(new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(-32)));
  return { address, sign: (message: string) => Buffer.from(sign(null, Buffer.from(message, "utf8"), privateKey)).toString("base64") };
}

/** The real handlers over in-memory nonces and the real ed25519 check. */
function handlers(carryOver?: (guestId: string, wallet: string) => Promise<boolean>) {
  const rows = new Map<string, LoginChallenge & { expiresAt: Date; used: boolean }>();
  let n = 0;
  const loginDeps: LoginDeps = {
    nonces: {
      issue: async (c) => void rows.set(c.nonce, { ...c, used: false }),
      claim: async (nonce, now) => {
        const row = rows.get(nonce);
        if (!row || row.used || row.expiresAt <= now) return null;
        row.used = true;
        return { nonce: row.nonce, issuedAt: row.issuedAt, domain: row.domain };
      },
    },
    verify: verifyWalletSignature,
    randomNonce: () => `nonce-${++n}`,
    now: Date.now,
  };
  return createAuthHandlers({ loginDeps: () => loginDeps, secret: () => SECRET, carryOver });
}

const post = (path: string, init: { origin?: string | null; cookie?: string; contentType?: string; body?: string } = {}) => {
  const headers = new Headers({ host: SITE });
  if (init.origin !== null) headers.set("origin", init.origin ?? `https://${SITE}`);
  if (init.cookie) headers.set("cookie", init.cookie);
  if (init.contentType) headers.set("content-type", init.contentType);
  return new Request(`https://${SITE}${path}`, { method: "POST", headers, body: init.body });
};

/** The nonce cookie's value from a Set-Cookie list. */
const nonceCookieOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .find((c) => c.startsWith("thresh_login_nonce="))
    ?.split(";")[0];

const sessionSet = (response: Response) => response.headers.getSetCookie().some((c) => c.startsWith("thresh_session=") && !c.includes("Max-Age=0"));

/** An attacker gets a nonce in their own browser and signs it with their own wallet. */
async function attackerSigned(h: ReturnType<typeof handlers>) {
  const attacker = keypair();
  const res = await h.handleNonce(post("/api/auth/nonce"));
  const { nonce, message } = (await res.json()) as { nonce: string; message: string };
  return { body: JSON.stringify({ nonce, address: attacker.address, signature: attacker.sign(message) }), cookie: nonceCookieOf(res)! };
}

describe("login routes refuse login CSRF", () => {
  it("the attack: a cross-site text/plain form posting an attacker's signed nonce, without the nonce cookie, sets no session", async () => {
    const h = handlers();
    const { body } = await attackerSigned(h);
    const res = await h.handleVerify(post("/api/auth/verify", { origin: "https://evil.example", contentType: "text/plain", body }));
    expect(res.status).toBe(403);
    expect(sessionSet(res)).toBe(false);
  });

  it("each defence holds on its own: foreign or missing Origin, a non-JSON body, a missing or other browser's nonce cookie", async () => {
    const h = handlers();
    const { body, cookie } = await attackerSigned(h);
    const json = "application/json";
    const attempts = [
      post("/api/auth/verify", { origin: "https://evil.example", contentType: json, cookie, body }),
      post("/api/auth/verify", { origin: null, contentType: json, cookie, body }),
      post("/api/auth/verify", { contentType: "text/plain", cookie, body }),
      post("/api/auth/verify", { contentType: json, body }),
      post("/api/auth/verify", { contentType: json, cookie: "thresh_login_nonce=nonce-999", body }),
    ];
    for (const request of attempts) {
      const res = await h.handleVerify(request);
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(sessionSet(res)).toBe(false);
    }
    expect((await h.handleNonce(post("/api/auth/nonce", { origin: "https://evil.example" }))).status).toBe(403);
    expect((await h.handleLogout(post("/api/auth/logout", { origin: "https://evil.example" }))).status).toBe(403);
  });

  it("the real flow: this site, JSON, the nonce this browser was given: a session cookie, and the nonce cookie cleared", async () => {
    const h = handlers();
    const me = keypair();
    const start = await h.handleNonce(post("/api/auth/nonce"));
    expect(start.status).toBe(200);
    const cookie = nonceCookieOf(start)!;
    expect(start.headers.getSetCookie().find((c) => c.startsWith("thresh_login_nonce="))).toMatch(/HttpOnly; Secure; SameSite=Strict/);
    const { nonce, message } = (await start.json()) as { nonce: string; message: string };
    const res = await h.handleVerify(post("/api/auth/verify", { contentType: "application/json", cookie, body: JSON.stringify({ nonce, address: me.address, signature: me.sign(message) }) }));
    expect(res.status).toBe(200);
    expect(sessionSet(res)).toBe(true);
    expect(res.headers.getSetCookie().some((c) => c.startsWith("thresh_login_nonce=;") && c.includes("Max-Age=0"))).toBe(true);
  });
});

describe("login carries the guest's things over to the wallet", () => {
  const GUEST = "AAAAAAAAAAAAAAAAAAAAAA";
  const guestCookie = (id = GUEST, secret = SECRET) => `thresh_guest=${sealGuest(id, secret)}`;

  /** A whole login of a fresh wallet from a browser that sends these cookies besides its nonce cookie. */
  async function login(h: ReturnType<typeof handlers>, extraCookie?: string) {
    const me = keypair();
    const start = await h.handleNonce(post("/api/auth/nonce"));
    const { nonce, message } = (await start.json()) as { nonce: string; message: string };
    const cookie = [nonceCookieOf(start)!, extraCookie].filter(Boolean).join("; ");
    const res = await h.handleVerify(post("/api/auth/verify", { contentType: "application/json", cookie, body: JSON.stringify({ nonce, address: me.address, signature: me.sign(message) }) }));
    return { res, wallet: me.address };
  }
  const guestCleared = (res: Response) => res.headers.getSetCookie().some((c) => c.startsWith("thresh_guest=;") && c.includes("Max-Age=0"));

  it("moves the guest's things to the wallet that signed, then clears the guest cookie", async () => {
    const moved: [string, string][] = [];
    const { res, wallet } = await login(handlers(async (guest, to) => (moved.push([guest, to]), true)), guestCookie());
    expect(res.status).toBe(200);
    expect(moved).toEqual([[GUEST, wallet]]);
    expect(guestCleared(res)).toBe(true);
  });

  it("keeps the guest cookie when something did not move, so the next login finishes it; the login itself still works", async () => {
    const { res } = await login(handlers(async () => false), guestCookie());
    expect(res.status).toBe(200);
    expect(sessionSet(res)).toBe(true);
    expect(guestCleared(res)).toBe(false);
  });

  it("moves nothing for a forged guest cookie (signed with another secret, or not a guest token) and for no cookie", async () => {
    let calls = 0;
    const h = handlers(async () => (calls++, true));
    await login(h, guestCookie(GUEST, "x".repeat(64)));
    await login(h, "thresh_guest=v1.AAAAAAAAAAAAAAAAAAAAAA.AAAA");
    await login(h);
    expect(calls).toBe(0);
  });
});
