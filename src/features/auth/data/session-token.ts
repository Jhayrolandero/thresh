import { createHmac, timingSafeEqual } from "node:crypto";

import { cleanWalletName, type Session } from "../domain/login";

/**
 * The session cookie's value: "v1.<payload>.<hmac>", base64url, HMAC-SHA256 with SESSION_SECRET.
 * Signed, not encrypted: it holds only the public wallet address, the wallet app's name and the expiry.
 */
const VERSION = "v1";

type Payload = { w: string; n: string | null; exp: number };

const b64 = (data: Buffer | string) => Buffer.from(data).toString("base64url");
const mac = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest();

export function sealSession(session: Session, secret: string): string {
  const payload: Payload = { w: session.wallet, n: session.walletName, exp: Math.floor(session.expiresAt / 1000) };
  const body = `${VERSION}.${b64(JSON.stringify(payload))}`;
  return `${body}.${b64(mac(secret, body))}`;
}

/** The session in a cookie value, or null when it is missing, forged, malformed or expired. */
export function openSession(token: string | undefined | null, secret: string, now: number): Session | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return null;
  const body = `${parts[0]}.${parts[1]}`;
  const given = Buffer.from(parts[2], "base64url");
  const expected = mac(secret, body);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  let payload: Partial<Payload>;
  try {
    payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")) as Partial<Payload>;
  } catch {
    return null;
  }
  if (typeof payload.w !== "string" || typeof payload.exp !== "number") return null;
  const expiresAt = payload.exp * 1000;
  if (expiresAt <= now) return null;
  return { wallet: payload.w, walletName: cleanWalletName(payload.n), expiresAt };
}
