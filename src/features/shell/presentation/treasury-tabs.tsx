"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { BellIcon, LayoutDashboardIcon, ListChecksIcon, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

type Tab = { label: string; segment: string; icon: LucideIcon };

const TABS: Tab[] = [
  { label: "Dashboard", segment: "", icon: LayoutDashboardIcon },
  { label: "Rules", segment: "/rules", icon: ListChecksIcon },
  { label: "Alerts", segment: "/alerts", icon: BellIcon },
];

export function TreasuryTabs({ address }: { address: string }) {
  const pathname = usePathname();
  const base = `/t/${address}`;

  return (
    <nav className="mt-2.5 flex" aria-label="Treasury sections">
      {TABS.map(({ label, segment, icon: Icon }) => {
        const href = base + segment;
        const active = pathname === href;
        return (
          <Link
            key={label}
            href={href}
            aria-current={active ? "page" : undefined}
            className={cn(
              "mr-[22px] inline-flex h-10 items-center gap-2 border-b-2 border-transparent px-0.5 font-medium text-muted-foreground hover:text-foreground",
              active && "border-primary text-foreground",
            )}
          >
            <Icon className="size-[15px]" />
            {label}
          </Link>
        );
      })}
    </nav>
  );
}
