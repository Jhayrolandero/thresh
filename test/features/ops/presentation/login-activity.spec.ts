import { generateKeyPairSync, sign } from "node:crypto";

import { describe, expect, it, vi } from "vitest";

import type { LoginDeps } from "@/features/auth/application/wallet-login";
import { verifyWalletSignature } from "@/features/auth/data/wallet-signature";
import type { LoginChallenge } from "@/features/auth/domain/login";
import { createAuthHandlers } from "@/features/auth/presentation/auth-routes";
import { encodeBase58 } from "@/features/treasury/domain/base58";

const SITE = "thresh.example";

function handlers(onLogin: (wallet: string) => Promise<void>) {
  const rows = new Map<string, LoginChallenge & { expiresAt: Date; used: boolean }>();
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
    randomNonce: () => "nonce-1",
    now: Date.now,
  };
  return createAuthHandlers({ loginDeps: () => loginDeps, secret: () => "s".repeat(64), onLogin });
}

const post = (path: string, extra: Record<string, string> = {}, body?: string) =>
  new Request(`https://${SITE}${path}`, { method: "POST", headers: { host: SITE, origin: `https://${SITE}`, "content-type": "application/json", ...extra }, body });

async function login(h: ReturnType<typeof handlers>, signWith: "right" | "wrong") {
  const mine = generateKeyPairSync("ed25519");
  const other = generateKeyPairSync("ed25519");
  const address = encodeBase58(new Uint8Array(mine.publicKey.export({ format: "der", type: "spki" }).subarray(-32)));
  const nonceResponse = await h.handleNonce(post("/api/auth/nonce"));
  const { nonce, message } = (await nonceResponse.json()) as { nonce: string; message: string };
  const cookie = nonceResponse.headers.getSetCookie().find((c) => c.startsWith("thresh_login_nonce="))!.split(";")[0];
  const key = signWith === "right" ? mine.privateKey : other.privateKey;
  const signature = Buffer.from(sign(null, Buffer.from(message, "utf8"), key)).toString("base64");
  return { address, response: await h.handleVerify(post("/api/auth/verify", { cookie }, JSON.stringify({ nonce, address, signature }))) };
}

describe("login notes the wallet for the ops page", () => {
  it("after a good signature, with the wallet that signed", async () => {
    const onLogin = vi.fn(async () => undefined);
    const { address, response } = await login(handlers(onLogin), "right");
    expect(response.status).toBe(200);
    expect(onLogin).toHaveBeenCalledWith(address);
  });

  it("not for a bad signature", async () => {
    const onLogin = vi.fn(async () => undefined);
    const { response } = await login(handlers(onLogin), "wrong");
    expect(response.status).toBe(401);
    expect(onLogin).not.toHaveBeenCalled();
  });
});
