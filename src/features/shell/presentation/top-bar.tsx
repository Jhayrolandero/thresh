import { Suspense } from "react";
import Link from "next/link";

import { AccountSlot, AccountSlotFallback } from "@/features/auth/presentation/account-slot";

import { LogoMark } from "./logo-mark";

/** The 48px top bar: the logo, linking home, then Connect wallet, or the logged-in wallet and New treasury. */
export function TopBar() {
  return (
    <header className="flex h-12 shrink-0 items-center gap-6 border-b border-border bg-background px-4">
      <Link href="/" aria-label="Thresh home" className="flex items-center gap-2.5 text-[15px] font-semibold tracking-[-0.01em] text-foreground">
        <LogoMark />
        <span>Thresh</span>
      </Link>
      <div className="flex-1" />
      <Suspense fallback={<AccountSlotFallback />}>
        <AccountSlot />
      </Suspense>
    </header>
  );
}