import { describe, expect, it } from "vitest";

import { LOGIN_BAD_SIGNATURE_LINE, LOGIN_EXPIRED_LINE, finishLogin, startLogin, type LoginDeps } from "@/features/auth/application/wallet-login";
import { LOGIN_NONCE_TTL_MS, SESSION_TTL_SECONDS, type LoginChallenge } from "@/features/auth/domain/login";

const WALLET = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const START = Date.UTC(2026, 11, 4, 12);

/** In-memory nonces with the repository's rules (one use, expiry); verify accepts only "signed:<message>". */
function fakeDeps() {
  const rows = new Map<string, LoginChallenge & { expiresAt: Date; used: boolean }>();
  const clock = { now: START };
  const verified: string[] = [];
  const deps: LoginDeps = {
    nonces: {
      issue: async (challenge) => void rows.set(challenge.nonce, { ...challenge, used: false }),
      claim: async (nonce, now) => {
        const row = rows.get(nonce);
        if (!row || row.used || row.expiresAt <= now) return null;
        row.used = true;
        return { nonce: row.nonce, issuedAt: row.issuedAt, domain: row.domain };
      },
    },
    verify: (_address, message, signature) => {
      verified.push(message);
      return Buffer.from(signature).toString("utf8") === `signed:${message}`;
    },
    randomNonce: () => "nonce-1",
    now: () => clock.now,
  };
  return { deps, clock, verified };
}

const signed = (message: string) => new Uint8Array(Buffer.from(`signed:${message}`));

describe("wallet login", () => {
  it("issues the brief's message and logs in with its signature, for 7 days", async () => {
    const { deps } = fakeDeps();
    const { nonce, message } = await startLogin(deps, "localhost:4100");
    expect(message).toBe(`Log in to Thresh: nonce-1 ${new Date(START).toISOString()} localhost:4100`);
    const outcome = await finishLogin(deps, { nonce, address: WALLET, signature: signed(message), walletName: "Phantom" });
    expect(outcome).toEqual({ ok: true, session: { wallet: WALLET, walletName: "Phantom", expiresAt: START + SESSION_TTL_SECONDS * 1000 } });
  });

  it("checks the message rebuilt from the server's record, so a page cannot pick what was signed", async () => {
    const { deps, verified } = fakeDeps();
    const { nonce, message } = await startLogin(deps, "thresh.app");
    const outcome = await finishLogin(deps, { nonce, address: WALLET, signature: signed("Log in to Thresh: nonce-1 other evil.example") });
    expect(outcome).toEqual({ ok: false, error: LOGIN_BAD_SIGNATURE_LINE });
    expect(verified).toEqual([message]);
  });

  it("a nonce works once, and not after 5 minutes", async () => {
    const { deps, clock } = fakeDeps();
    const first = await startLogin(deps, "thresh.app");
    await finishLogin(deps, { nonce: first.nonce, address: WALLET, signature: signed(first.message) });
    expect(await finishLogin(deps, { nonce: first.nonce, address: WALLET, signature: signed(first.message) })).toEqual({ ok: false, error: LOGIN_EXPIRED_LINE });

    const late = await startLogin(deps, "thresh.app");
    clock.now += LOGIN_NONCE_TTL_MS;
    expect(await finishLogin(deps, { nonce: late.nonce, address: WALLET, signature: signed(late.message) })).toEqual({ ok: false, error: LOGIN_EXPIRED_LINE });
  });

  it("refuses an address that is not a Solana address before touching the nonce", async () => {
    const { deps } = fakeDeps();
    const { nonce, message } = await startLogin(deps, "thresh.app");
    expect(await finishLogin(deps, { nonce, address: "nope", signature: signed(message) })).toEqual({ ok: false, error: LOGIN_BAD_SIGNATURE_LINE });
    expect((await finishLogin(deps, { nonce, address: WALLET, signature: signed(message) })).ok).toBe(true);
  });
});
