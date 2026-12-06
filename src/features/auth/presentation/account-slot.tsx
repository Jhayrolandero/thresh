import { connection } from "next/server";

import { readAdminWallet } from "@/features/ops/application/server-admin";

import { readServerSession } from "../application/server-auth";
import { AccountMenu } from "./account-menu";
import { ConnectWalletButton } from "./connect-wallet-button";

/**
 * The header's right side. Logged out: Connect wallet (Connect wallet artboard). Logged in: the
 * short wallet with its Log out menu. New treasury lives only in the sidebar's + (user, 2026-12-06).
 */
export async function AccountSlot() {
  await connection();
  const session = await readServerSession();
  if (!session) return <ConnectWalletButton />;
  const admin = (await readAdminWallet()) !== null;
  return <AccountMenu wallet={session.wallet} admin={admin} />;
}

/** Holds the header's right side while the session is read, so nothing jumps. */
export function AccountSlotFallback() {
  return <div className="h-8 w-[132px]" aria-hidden />;
}
