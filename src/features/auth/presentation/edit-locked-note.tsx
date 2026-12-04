"use client";

import { cn } from "@/lib/utils";

import { EDIT_REFUSED_LINE } from "../domain/edit-rights";
import { ConnectWalletButton } from "./connect-wallet-button";

/**
 * Shown where edit controls would be for a visitor who may not change this treasury: the reason,
 * and Connect wallet when nobody is logged in.
 */
export function EditLockedNote({ loggedIn, className, onLoggedIn }: { loggedIn: boolean; className?: string; onLoggedIn?: () => void }) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)} data-edit-locked="">
      <p className="text-[13px] text-muted-foreground">{EDIT_REFUSED_LINE}</p>
      {!loggedIn && <ConnectWalletButton onLoggedIn={onLoggedIn} />}
    </div>
  );
}
