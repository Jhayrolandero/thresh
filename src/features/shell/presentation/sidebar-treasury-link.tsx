"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { parseNetwork } from "@/features/treasury/domain/network";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { cn } from "@/lib/utils";

/** One watched treasury in the sidebar: initials square, name, alert count; a white bar on the left marks the open one. */
export function SidebarTreasuryLink({
  href,
  address,
  network,
  label,
  initials,
  children,
}: {
  href: string;
  address: string;
  network: SolanaNetwork;
  label: string;
  initials: string;
  children?: ReactNode;
}) {
  const pathname = usePathname();
  const current = parseNetwork(useSearchParams().get("network") ?? undefined);
  const active = (pathname === `/t/${address}` || pathname.startsWith(`/t/${address}/`)) && current === network;
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-[38px] items-center gap-2.5 px-3 text-[13.5px] text-[#d4d4d4] hover:bg-raise hover:text-white",
        active && "bg-raise text-white shadow-[inset_2px_0_0_var(--foreground)]",
      )}
    >
      <span
        className={cn(
          "grid size-[22px] shrink-0 place-items-center border font-mono text-[9.5px] font-medium",
          active ? "border-primary/45 text-accent-text" : "border-border text-muted-foreground",
        )}
        aria-hidden
      >
        {initials}
      </span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {network === "devnet" && <span className="font-mono text-[10px] text-dim">devnet</span>}
      {children}
    </Link>
  );
}
