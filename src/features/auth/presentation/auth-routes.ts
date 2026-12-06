import { randomBytes } from "node:crypto";

import { z } from "zod";

import { ChatRepository } from "@/features/agent/data/chat-repository";
import { recordAfterResponse } from "@/features/ops/application/server-activity";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { WatcherRepository } from "@/features/treasury/data/db/watcher-repository";

import { carryGuestOver } from "../application/guest-carry-over";
import { finishLogin, startLogin, type LoginDeps } from "../application/wallet-login";
import { readSessionSecret } from "../data/auth-env";
import { guestCookieHeader, guestCookieSecure, openGuest } from "../data/guest-token";
import { LoginNonceRepository } from "../data/login-nonce-repository";
import { sealSession } from "../data/session-token";
import { verifyWalletSignature } from "../data/wallet-signature";
import { LOGIN_NONCE_COOKIE, LOGIN_NONCE_TTL_MS, SESSION_COOKIE, SESSION_TTL_SECONDS } from "../domain/login";
import { GUEST_COOKIE } from "../domain/owner";

const NOT_SET_UP = "Wallet login isn't set up on this server.";
const FAILED = "Couldn't log you in. Try again in a moment.";
const FORBIDDEN = "Log in from this site.";
export const LOGIN_RESTART_LINE = "That sign-in didn't start in this browser. Try again.";

const verifyBody = z.object({
  nonce: z.string().min(1).max(100),
  address: z.string().min(32).max(44),
  /** base64 of the 64-byte ed25519 signature. */
  signature: z.string().min(1).max(200),
  walletName: z.string().max(200).optional(),
});

export type AuthRouteDeps = {
  loginDeps: () => LoginDeps;
  secret: () => string | null;
  /** Called with the wallet after a good signature (the ops feature counts the login). Must not throw. */
  onLogin?: (wallet: string) => void;
  /** Moves the guest's watched treasuries and chats to the wallet; true when all moved. Must not throw. */
  carryOver?: (guestId: string, wallet: string) => Promise<boolean>;
};

const serverDeps: AuthRouteDeps = {
  loginDeps: () => ({
    nonces: new LoginNonceRepository(createServerDb()),
    verify: verifyWalletSignature,
    randomNonce: () => randomBytes(16).toString("hex"),
    now: Date.now,
  }),
  secret: readSessionSecret,
  onLogin: (wallet) => recordAfterResponse({ action: "login", wallet }),
  carryOver: (guestId, wallet) => {
    const db = createServerDb();
    return carryGuestOver({ watchers: new WatcherRepository(db), chats: new ChatRepository(db) }, guestId, wallet);
  },
};

/** The domain the message names: the host the page talks to (no scheme). */
function domainOf(request: Request): string {
  return request.headers.get("host") ?? new URL(request.url).host;
}

/**
 * Only this site's own pages may call the login routes: a browser always sends Origin on a
 * cross-site POST, so a form or script on another site is refused (login CSRF).
 */
function sameOrigin(request: Request): boolean {
  const origin = request.headers.get("origin");
  if (!origin) return false;
  try {
    return new URL(origin).host === domainOf(request);
  } catch {
    return false;
  }
}

/** A cookie value from the request's Cookie header. */
function cookieOf(request: Request, name: string): string | null {
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

/** Always Secure: browsers treat http://localhost as a secure context, so the cookie still sticks in local dev. */
function sessionCookie(value: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

/** The nonce cookie: only the login routes see it, it lives as long as the nonce, and no other site can send it. */
function nonceCookie(value: string, maxAge: number): string {
  return `${LOGIN_NONCE_COOKIE}=${value}; Path=/api/auth; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Strict`;
}

const json = (body: unknown, status: number, cookies: string[] = []) => {
  const headers = new Headers({ "cache-control": "no-store" });
  for (const cookie of cookies) headers.append("set-cookie", cookie);
  return Response.json(body, { status, headers });
};

export function createAuthHandlers(deps: AuthRouteDeps) {
  return {
    /** POST /api/auth/nonce: a one-use nonce and the message to sign, bound to this browser by an httpOnly cookie. */
    async handleNonce(request: Request): Promise<Response> {
      if (!sameOrigin(request)) return json({ error: FORBIDDEN }, 403);
      if (!deps.secret()) return json({ error: NOT_SET_UP }, 503);
      try {
        const challenge = await startLogin(deps.loginDeps(), domainOf(request));
        return json(challenge, 200, [nonceCookie(challenge.nonce, LOGIN_NONCE_TTL_MS / 1000)]);
      } catch {
        // Driver errors can carry hosts: never forward them.
        return json({ error: FAILED }, 500);
      }
    },

    /**
     * POST /api/auth/verify: checks the signature and sets the session cookie (httpOnly, Secure,
     * SameSite=Lax, 7 days), and moves the guest's treasuries and chats to the wallet. Refused unless it comes from this site, as JSON, with the nonce this
     * browser was given: so another site can't log a visitor in as someone else.
     */
    async handleVerify(request: Request): Promise<Response> {
      if (!sameOrigin(request)) return json({ error: FORBIDDEN }, 403);
      if (!(request.headers.get("content-type") ?? "").toLowerCase().startsWith("application/json")) return json({ error: FAILED }, 415);
      const secret = deps.secret();
      if (!secret) return json({ error: NOT_SET_UP }, 503);
      let parsed;
      try {
        parsed = verifyBody.safeParse(await request.json());
      } catch {
        parsed = null;
      }
      if (!parsed?.success) return json({ error: FAILED }, 400);
      const { nonce, address, signature, walletName } = parsed.data;
      const clearNonce = nonceCookie("", 0);
      if (cookieOf(request, LOGIN_NONCE_COOKIE) !== nonce) return json({ error: LOGIN_RESTART_LINE }, 403, [clearNonce]);
      try {
        const outcome = await finishLogin(deps.loginDeps(), { nonce, address, signature: Buffer.from(signature, "base64"), walletName });
        if (!outcome.ok) return json({ error: outcome.error }, 401, [clearNonce]);
        const { session } = outcome;
        deps.onLogin?.(session.wallet);
        const cookies = [sessionCookie(sealSession(session, secret), SESSION_TTL_SECONDS), clearNonce];
        // What this browser's guest watched and chatted becomes the wallet's. The guest cookie is cleared only once it all moved
        // (the guest then has nothing left); if it did not, the cookie stays and the next login finishes the move.
        const guest = openGuest(cookieOf(request, GUEST_COOKIE), secret);
        if (guest && deps.carryOver && (await deps.carryOver(guest, session.wallet))) cookies.push(guestCookieHeader(GUEST_COOKIE, "", guestCookieSecure(), 0));
        return json({ wallet: session.wallet, walletName: session.walletName }, 200, cookies);
      } catch {
        return json({ error: FAILED }, 500, [clearNonce]);
      }
    },

    /** POST /api/auth/logout: clears the session cookie (from this site only). */
    handleLogout(request: Request): Response {
      if (!sameOrigin(request)) return json({ error: FORBIDDEN }, 403);
      return json({ ok: true }, 200, [sessionCookie("", 0)]);
    },
  };
}

export const { handleNonce, handleVerify, handleLogout } = createAuthHandlers(serverDeps);
