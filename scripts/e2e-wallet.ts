/**
 * A test Solana wallet for the e2e checks, registered in the page through the Wallet Standard
 * (the same way Phantom or Solflare announce themselves), so the app's own "Connect wallet"
 * dialog finds it and logs in with a real ed25519 signature. The secret key stays in Node: the
 * page asks Node to sign through an exposed function and only ever sees the public key.
 *
 * - loadKeypair(path) reads a JSON byte array keypair (.keys/e2e-member.json).
 * - installTestWallet(context, wallet) registers "E2E Wallet" in every page of the context; its
 *   current account is whatever wallet.current is when the page connects, so a test can switch keys.
 *   It signs messages (login) and transactions (votes), both in Node.
 * - e2eSquad() is the devnet test Squad (E2E_SQUAD_MULTISIG, its vault) and its member's keypair.
 * - logInAs(context, baseUrl, keypair) logs in without the dialog (the same /api/auth calls the
 *   dialog makes, signed the same way): the cookie changes and the open page is not reloaded.
 */
import { createPrivateKey, sign } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { Keypair, VersionedTransaction } from "@solana/web3.js";
import type { BrowserContext } from "playwright-core";

import { deriveSquadsVault } from "@/features/treasury/data/solana/squads";

export const TEST_WALLET_NAME = "E2E Wallet";
const PKCS8_ED25519_PREFIX = Buffer.from("302e020100300506032b657004220420", "hex");

export function loadKeypair(path: string): Keypair {
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(path, "utf8")) as number[]));
}

export function signMessage(keypair: Keypair, message: Uint8Array): Uint8Array {
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519_PREFIX, Buffer.from(keypair.secretKey.slice(0, 32))]), format: "der", type: "pkcs8" });
  return new Uint8Array(sign(null, Buffer.from(message), key));
}

/** current: the key the page connects and signs with. decline: the wallet refuses to sign (after signDelayMs), like a user pressing Cancel. */
export type TestWallet = { current: Keypair; decline?: boolean; signDelayMs?: number };

/**
 * Runs in the page: the Wallet Standard handshake, with signing handed to Node. Kept as plain
 * script text: tsx rewrites functions (it adds __name helpers), which would break a serialized one.
 */
const REGISTER_IN_PAGE = `(() => {
  const name = ${JSON.stringify(TEST_WALLET_NAME)};
  const chains = ["solana:devnet", "solana:mainnet"];
  let accounts = [];
  const listeners = new Set();
  const wallet = {
    version: "1.0.0",
    name,
    icon: "data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHZpZXdCb3g9IjAgMCAxIDEiLz4=",
    chains,
    get accounts() { return accounts; },
    features: {
      "standard:connect": {
        version: "1.0.0",
        connect: async () => {
          const { address, publicKey } = await window.__e2eAccount();
          accounts = [{ address, publicKey: new Uint8Array(publicKey), chains, features: ["solana:signMessage", "solana:signTransaction"] }];
          listeners.forEach((listener) => listener({ accounts }));
          return { accounts };
        },
      },
      "standard:events": {
        version: "1.0.0",
        on: (event, listener) => { listeners.add(listener); return () => listeners.delete(listener); },
      },
      "solana:signMessage": {
        version: "1.0.0",
        signMessage: (...inputs) => Promise.all(inputs.map(async ({ message }) => ({
          signedMessage: message,
          signature: new Uint8Array(await window.__e2eSign(Array.from(message))),
        }))),
      },
      "solana:signTransaction": {
        version: "1.0.0",
        supportedTransactionVersions: ["legacy", 0],
        signTransaction: (...inputs) => Promise.all(inputs.map(async ({ transaction }) => ({
          signedTransaction: new Uint8Array(await window.__e2eSignTransaction(Array.from(transaction))),
        }))),
      },
    },
  };
  const callback = ({ register }) => register(wallet);
  window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: callback }));
  window.addEventListener("wallet-standard:app-ready", (event) => callback(event.detail));
})();`;

export async function installTestWallet(context: BrowserContext, wallet: TestWallet): Promise<void> {
  await context.exposeFunction("__e2eAccount", () => ({ address: wallet.current.publicKey.toBase58(), publicKey: Array.from(wallet.current.publicKey.toBytes()) }));
  await context.exposeFunction("__e2eSign", async (message: number[]) => {
    if (wallet.signDelayMs) await new Promise((resolve) => setTimeout(resolve, wallet.signDelayMs));
    if (wallet.decline) throw new Error("User rejected the request.");
    return Array.from(signMessage(wallet.current, Uint8Array.from(message)));
  });
  // Votes: the page hands over the unsigned transaction's bytes, Node signs it with the current key (the key never enters the page).
  await context.exposeFunction("__e2eSignTransaction", async (bytes: number[]) => {
    if (wallet.decline) throw new Error("User rejected the request.");
    const tx = VersionedTransaction.deserialize(Uint8Array.from(bytes));
    tx.sign([wallet.current]);
    return Array.from(tx.serialize());
  });
  await context.addInitScript({ content: REGISTER_IN_PAGE });
}

/** Logs in as keypair through the login API (no dialog, no reload): the context's cookie changes. */
export async function logInAs(context: BrowserContext, baseUrl: string, keypair: Keypair): Promise<void> {
  // The same request a page makes: this site's Origin, JSON, and the nonce cookie the first call sets.
  const headers = { origin: new URL(baseUrl).origin };
  const nonceResponse = await context.request.post(new URL("/api/auth/nonce", baseUrl).href, { headers });
  if (!nonceResponse.ok()) throw new Error(`login: nonce answered ${nonceResponse.status()}`);
  const { nonce, message } = (await nonceResponse.json()) as { nonce: string; message: string };
  const signature = Buffer.from(signMessage(keypair, new TextEncoder().encode(message))).toString("base64");
  const verify = await context.request.post(new URL("/api/auth/verify", baseUrl).href, {
    headers,
    data: { nonce, address: keypair.publicKey.toBase58(), signature, walletName: TEST_WALLET_NAME },
  });
  if (!verify.ok()) throw new Error(`login: verify answered ${verify.status()}`);
}

/** The devnet test Squad made by pnpm e2e:squad-setup: its multisig, its vault (what is watched) and its member. */
export function e2eSquad(): { multisig: string; vault: string; member: Keypair } {
  const multisig = process.env.E2E_SQUAD_MULTISIG?.trim();
  if (!multisig) throw new Error("E2E_SQUAD_MULTISIG is not set: run pnpm e2e:squad-setup once");
  return { multisig, vault: deriveSquadsVault(multisig), member: loadKeypair(resolve(".keys/e2e-member.json")) };
}
