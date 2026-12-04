"use client";

import { cn } from "@/lib/utils";
import { buttonVariants } from "@/components/ui/button";

import { useWalletLogin } from "./wallet-login-provider";

/** The canvas's wallet glyph (Connect wallet artboard). */
export function WalletGlyph({ className }: { className?: string }) {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden className={cn("shrink-0", className)}>
      <rect x="3" y="6" width="18" height="14" />
      <path d="M3 10h18M16 15h2" />
    </svg>
  );
}

/** "Connect wallet": the header's outlined orange button (Connect wallet artboard); inline in the chat and on treasury pages too. */
export function ConnectWalletButton({ onLoggedIn, className }: { onLoggedIn?: () => void; className?: string }) {
  const login = useWalletLogin();
  return (
    <button type="button" onClick={() => login.open(onLoggedIn)} className={cn(buttonVariants({ variant: "secondary" }), "h-8 cursor-pointer gap-1.5 px-3 text-[13px]", className)}>
      <WalletGlyph />
      Connect wallet
    </button>
  );
}
