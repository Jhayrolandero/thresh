"use client";

import type { ReactNode } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

import { parseNetwork } from "@/features/treasury/domain/network";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { cn } from "@/lib/utils";

/** One watched treasury in the sidebar (HF .navi): avatar, label, badge; highlighted on its own pages. */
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
        "flex h-[34px] items-center gap-2.5 rounded-md px-2.5 text-sm text-muted-foreground hover:bg-secondary hover:text-foreground",
        active && "bg-secondary text-foreground shadow-[inset_2px_0_0_var(--primary)]",
      )}
    >
      <span
        className={cn(
          "grid size-[22px] shrink-0 place-items-center rounded-md text-[9px] font-bold",
          active ? "bg-primary text-primary-foreground" : "bg-input text-foreground",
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
