"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { BellIcon, LayoutDashboardIcon, ListChecksIcon, type LucideIcon } from "lucide-react";
import type { MemberNetworks } from "@/features/auth/application/member-networks";
import { parseNetwork } from "@/features/treasury/domain/network";
import { cn } from "@/lib/utils";

type Tab = { label: string; segment: string; icon: LucideIcon; membersOnly?: boolean };

const TABS: Tab[] = [
  { label: "Dashboard", segment: "", icon: LayoutDashboardIcon },
  { label: "Rules", segment: "/rules", icon: ListChecksIcon, membersOnly: true },
  { label: "Alerts", segment: "/alerts", icon: BellIcon, membersOnly: true },
];

/** members: where the visitor belongs to the treasury's Squad; Rules and Alerts are for them only. */
export function TreasuryTabs({ address, members }: { address: string; members: MemberNetworks }) {
  const pathname = usePathname();
  const base = `/t/${address}`;
  // A devnet treasury keeps its network when you switch tabs.
  const network = parseNetwork(useSearchParams().get("network") ?? undefined);
  const isMember = members[network] === true;
  const query = network === "mainnet" ? "" : `?network=${network}`;

  return (
    <nav className="flex gap-7" aria-label="Treasury sections">
      {TABS.filter((tab) => isMember || !tab.membersOnly).map(({ label, segment, icon: Icon }) => {
        const path = base + segment;
        const href = path + query;
        const active = pathname === path;
        return (
          <Link
            key={label}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "inline-flex h-11 items-center gap-2 text-sm font-medium text-muted-foreground hover:text-foreground",
              active && "text-foreground shadow-[inset_0_-2px_0_var(--primary)]",
            )}
          >
            <Icon className="size-[15px]" strokeWidth={1.75} />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
