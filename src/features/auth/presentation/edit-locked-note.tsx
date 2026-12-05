"use client";

import { cn } from "@/lib/utils";

import { EDIT_CHECK_FAILED_LINE, EDIT_REFUSED_LINE } from "../domain/edit-rights";
import { ConnectWalletButton } from "./connect-wallet-button";

/**
 * Shown where edit controls would be for a visitor who may not change this treasury: the reason,
 * and Connect wallet when nobody is logged in. checkFailed: membership could not be read on chain,
 * which is not a "no", so it says that instead. reason: a more specific line for the place it sits.
 */
export function EditLockedNote({
  loggedIn,
  checkFailed = false,
  reason,
  className,
  onLoggedIn,
}: {
  loggedIn: boolean;
  checkFailed?: boolean;
  reason?: string;
  className?: string;
  onLoggedIn?: () => void;
}) {
  return (
    <div className={cn("flex flex-wrap items-center gap-3", className)} data-edit-locked="">
      <p className="text-[13px] text-muted-foreground">{checkFailed ? EDIT_CHECK_FAILED_LINE : (reason ?? EDIT_REFUSED_LINE)}</p>
      {!loggedIn && <ConnectWalletButton onLoggedIn={onLoggedIn} />}
    </div>
  );
}
