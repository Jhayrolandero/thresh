"use client";

import { useEffect, useSyncExternalStore } from "react";
import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { StandardConnect, type StandardConnectFeature } from "@wallet-standard/features";
import { SolanaSignMessage, type SolanaSignMessageFeature } from "@solana/wallet-standard-features";

/**
 * Every Solana wallet installed in this browser, via the Wallet Standard (Phantom, Solflare,
 * Backpack, Glow, ...): auto-detected, no per-wallet code. A wallet is listed when it speaks a
 * Solana chain and can connect and sign a message.
 */
function canLogIn(wallet: Wallet): boolean {
  return wallet.chains.some((chain) => chain.startsWith("solana:")) && StandardConnect in wallet.features && SolanaSignMessage in wallet.features;
}

let snapshot: readonly Wallet[] = [];
const EMPTY: readonly Wallet[] = [];

function subscribe(onChange: () => void): () => void {
  const registry = getWallets();
  const refresh = () => {
    snapshot = registry.get().filter(canLogIn);
    onChange();
  };
  refresh();
  const offRegister = registry.on("register", refresh);
  const offUnregister = registry.on("unregister", refresh);
  return () => {
    offRegister();
    offUnregister();
  };
}

let mobileRegistered: Promise<void> | null = null;

/**
 * The Solana Mobile Wallet Adapter, as one more Wallet Standard wallet: on an Android browser it
 * opens the phone's wallet app. It registers nothing elsewhere. (A QR handoff to a phone needs a
 * reflector host, which the library leaves to the app: not set up.) Once per page: the login
 * dialog and transaction signing (votes) both call it before they list wallets, so a member who
 * comes back with a session (no dialog this time) can still sign from a phone.
 */
export function registerMobileWallet(): Promise<void> {
  mobileRegistered ??= registerMwa().catch(() => {
    mobileRegistered = null;
  });
  return mobileRegistered;
}

async function registerMwa(): Promise<void> {
  const mwa = await import("@solana-mobile/wallet-standard-mobile");
  mwa.registerMwa({
    appIdentity: { name: "Thresh", uri: window.location.origin },
    authorizationCache: mwa.createDefaultAuthorizationCache(),
    chains: ["solana:mainnet", "solana:devnet"],
    chainSelector: mwa.createDefaultChainSelector(),
    onWalletNotFound: mwa.createDefaultWalletNotFoundHandler(),
  });
}

export function useSolanaWallets(): readonly Wallet[] {
  useEffect(() => {
    registerMobileWallet().catch(() => {});
  }, []);
  return useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
}

/** Two letters for a wallet's square (the canvas shows "PH" for Phantom): its first two letters. */
export function walletMono(name: string): string {
  return name.replace(/[^A-Za-z0-9]/g, "").slice(0, 2).toUpperCase() || "W";
}

export class WalletLoginError extends Error {}

const DECLINED = "The wallet didn't sign. Try again.";

function base64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

async function postJson(path: string, body?: unknown): Promise<Record<string, unknown>> {
  const response = await fetch(path, {
    method: "POST",
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const data = (await response.json().catch(() => ({}))) as Record<string, unknown>;
  if (!response.ok) throw new WalletLoginError(typeof data.error === "string" ? data.error : "Couldn't log you in. Try again in a moment.");
  return data;
}

/**
 * Sign In With Solana: connect, ask the server for a one-use nonce and its message, have the wallet
 * sign it, send the signature back. The server sets the session cookie. No transaction is made.
 */
export async function logInWithWallet(wallet: Wallet): Promise<{ wallet: string }> {
  let account: WalletAccount | undefined;
  try {
    const { accounts } = await (wallet.features[StandardConnect] as StandardConnectFeature[typeof StandardConnect]).connect();
    account = accounts.find((a) => a.chains.some((chain) => chain.startsWith("solana:"))) ?? accounts[0];
  } catch {
    throw new WalletLoginError("The wallet didn't connect. Try again.");
  }
  if (!account) throw new WalletLoginError("The wallet shared no account.");

  const { nonce, message } = await postJson("/api/auth/nonce");
  if (typeof nonce !== "string" || typeof message !== "string") throw new WalletLoginError("Couldn't log you in. Try again in a moment.");

  let signature: Uint8Array;
  try {
    const sign = (wallet.features[SolanaSignMessage] as SolanaSignMessageFeature[typeof SolanaSignMessage]).signMessage;
    const [signed] = await sign({ account, message: new TextEncoder().encode(message) });
    signature = signed.signature;
  } catch {
    throw new WalletLoginError(DECLINED);
  }
  await postJson("/api/auth/verify", { nonce, address: account.address, signature: base64(signature), walletName: wallet.name });
  return { wallet: account.address };
}

/** Clears the session cookie. */
export async function logOut(): Promise<void> {
  await fetch("/api/auth/logout", { method: "POST" });
}
