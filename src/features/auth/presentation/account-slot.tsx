import Link from "next/link";
import { connection } from "next/server";
import { PlusIcon } from "lucide-react";

import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

import { readAdminWallet } from "@/features/ops/application/server-admin";

import { readServerSession } from "../application/server-auth";
import { AccountMenu } from "./account-menu";
import { ConnectWalletButton } from "./connect-wallet-button";

/**
 * The header's right side. Logged out: Connect wallet (Connect wallet artboard). Logged in: the
 * short wallet with its Log out menu, then New treasury (Main-squads artboard).
 */
export async function AccountSlot() {
  await connection();
  const session = await readServerSession();
  if (!session) return <ConnectWalletButton />;
  const admin = (await readAdminWallet()) !== null;
  return (
    <div className="flex items-center gap-6">
      <AccountMenu wallet={session.wallet} admin={admin} />
      <Link href="/" className={cn(buttonVariants({ variant: "secondary" }), "h-8 gap-1.5 px-3 text-[13px]")}>
        <PlusIcon className="size-3.5" strokeWidth={1.75} />
        New treasury
      </Link>
    </div>
  );
}

/** Holds the header's right side while the session is read, so nothing jumps. */
export function AccountSlotFallback() {
  return <div className="h-8 w-[132px]" aria-hidden />;
}
