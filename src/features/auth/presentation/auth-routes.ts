import { randomBytes } from "node:crypto";

import { z } from "zod";

import { createServerDb } from "@/features/treasury/data/db/server-db";

import { finishLogin, startLogin, type LoginDeps } from "../application/wallet-login";
import { readSessionSecret } from "../data/auth-env";
import { LoginNonceRepository } from "../data/login-nonce-repository";
import { sealSession } from "../data/session-token";
import { verifyWalletSignature } from "../data/wallet-signature";
import { SESSION_COOKIE, SESSION_TTL_SECONDS } from "../domain/login";

const NOT_SET_UP = "Wallet login isn't set up on this server.";
const FAILED = "Couldn't log you in. Try again in a moment.";

const verifyBody = z.object({
  nonce: z.string().min(1).max(100),
  address: z.string().min(32).max(44),
  /** base64 of the 64-byte ed25519 signature. */
  signature: z.string().min(1).max(200),
  walletName: z.string().max(200).optional(),
});

function loginDeps(): LoginDeps {
  return {
    nonces: new LoginNonceRepository(createServerDb()),
    verify: verifyWalletSignature,
    randomNonce: () => randomBytes(16).toString("hex"),
    now: Date.now,
  };
}

/** The domain the message names: the host the page talks to (no scheme). */
function domainOf(request: Request): string {
  return request.headers.get("host") ?? new URL(request.url).host;
}

/** Always Secure: browsers treat http://localhost as a secure context, so the cookie still sticks in local dev. */
function cookieHeader(value: string, maxAge: number): string {
  return `${SESSION_COOKIE}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; Secure; SameSite=Lax`;
}

/** POST /api/auth/nonce: a one-use nonce and the message to sign. */
export async function handleNonce(request: Request): Promise<Response> {
  if (!readSessionSecret()) return Response.json({ error: NOT_SET_UP }, { status: 503 });
  try {
    return Response.json(await startLogin(loginDeps(), domainOf(request)), { headers: { "cache-control": "no-store" } });
  } catch {
    // Driver errors can carry hosts: never forward them.
    return Response.json({ error: FAILED }, { status: 500 });
  }
}

/** POST /api/auth/verify: checks the signature and sets the session cookie (httpOnly, Secure, SameSite=Lax, 7 days). */
export async function handleVerify(request: Request): Promise<Response> {
  const secret = readSessionSecret();
  if (!secret) return Response.json({ error: NOT_SET_UP }, { status: 503 });
  let parsed;
  try {
    parsed = verifyBody.safeParse(await request.json());
  } catch {
    parsed = null;
  }
  if (!parsed?.success) return Response.json({ error: FAILED }, { status: 400 });
  const { nonce, address, signature, walletName } = parsed.data;
  try {
    const outcome = await finishLogin(loginDeps(), { nonce, address, signature: Buffer.from(signature, "base64"), walletName });
    if (!outcome.ok) return Response.json({ error: outcome.error }, { status: 401 });
    const { session } = outcome;
    return Response.json(
      { wallet: session.wallet, walletName: session.walletName },
      { headers: { "set-cookie": cookieHeader(sealSession(session, secret), SESSION_TTL_SECONDS), "cache-control": "no-store" } },
    );
  } catch {
    return Response.json({ error: FAILED }, { status: 500 });
  }
}

/** POST /api/auth/logout: clears the session cookie. */
export function handleLogout(): Response {
  return Response.json({ ok: true }, { headers: { "set-cookie": cookieHeader("", 0), "cache-control": "no-store" } });
}
