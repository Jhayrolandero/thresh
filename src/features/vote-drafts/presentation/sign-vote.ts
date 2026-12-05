"use client";

import { getWallets } from "@wallet-standard/app";
import type { Wallet, WalletAccount } from "@wallet-standard/base";
import { StandardConnect, type StandardConnectFeature } from "@wallet-standard/features";
import { SolanaSignTransaction, type SolanaSignTransactionFeature } from "@solana/wallet-standard-features";

import { registerMobileWallet } from "@/features/auth/presentation/solana-wallets";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** A failure the panel shows as is. */
export class SignVoteError extends Error {}

/** Registers the shared wallet adapters early (the vote panel calls it when it mounts), so signing finds them at once. */
export const prepareWallets = (): Promise<void> => registerMobileWallet();

/** A wallet that can sign a transaction without sending it (the server sends it on the vote's own network). */
function canSignTransactions(wallet: Wallet): boolean {
  return wallet.chains.some((chain) => chain.startsWith("solana:")) && StandardConnect in wallet.features && SolanaSignTransaction in wallet.features;
}

const toBytes = (base64: string) => Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

/** The logged-in wallet's account in this browser: the wallet it logged in with first, connected if it isn't yet. */
async function sessionAccount(sessionWallet: string, walletName: string | null): Promise<{ wallet: Wallet; account: WalletAccount }> {
  // The phone wallet (Mobile Wallet Adapter) is registered by the app, not announced by an extension: a member back
  // with a session never opened the login dialog that used to register it.
  await registerMobileWallet();
  const wallets = getWallets().get().filter(canSignTransactions);
  const already = wallets.flatMap((wallet) => wallet.accounts.filter((a) => a.address === sessionWallet).map((account) => ({ wallet, account })))[0];
  if (already) return already;
  const wallet = wallets.find((w) => w.name === walletName) ?? wallets[0];
  if (!wallet) throw new SignVoteError("No wallet in this browser can sign a transaction. Open the wallet you logged in with.");
  let accounts: readonly WalletAccount[];
  try {
    ({ accounts } = await (wallet.features[StandardConnect] as StandardConnectFeature[typeof StandardConnect]).connect());
  } catch {
    throw new SignVoteError("The wallet didn't connect. Try again.");
  }
  const account = accounts.find((a) => a.address === sessionWallet);
  if (!account) {
    const other = accounts[0]?.address;
    throw new SignVoteError(
      `${wallet.name} is on ${other ? shortenAddress(other) : "another account"}, but you're logged in as ${shortenAddress(sessionWallet)}. Switch accounts in the wallet, or log in again with this one.`,
    );
  }
  return { wallet, account };
}

/**
 * Has the logged-in wallet sign the unsigned vote transaction (base64) and
 * returns it signed (base64). Nothing is sent from the browser: the server
 * checks it is the vote it built and sends it on the vote's network.
 */
export async function signVoteTransaction(sessionWallet: string, walletName: string | null, transaction: string, network: SolanaNetwork): Promise<string> {
  const { wallet, account } = await sessionAccount(sessionWallet, walletName);
  try {
    const sign = (wallet.features[SolanaSignTransaction] as SolanaSignTransactionFeature[typeof SolanaSignTransaction]).signTransaction;
    const [signed] = await sign({ account, transaction: toBytes(transaction), chain: `solana:${network}` });
    return toBase64(signed.signedTransaction);
  } catch {
    throw new SignVoteError("The wallet didn't sign. Try again.");
  }
}
