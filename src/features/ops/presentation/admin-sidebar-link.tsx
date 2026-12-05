"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ShieldIcon } from "lucide-react";

import { cn } from "@/lib/utils";

/** The sidebar's Admin entry (Admin artboard): a shield square and the name, a white bar on the left while the page is open. */
export function AdminSidebarLink() {
  const active = usePathname() === "/admin";
  return (
    <Link
      href="/admin"
      aria-current={active ? "page" : undefined}
      className={cn("flex h-[38px] items-center gap-2.5 px-3 text-[13.5px] text-[#d4d4d4] hover:bg-raise hover:text-white", active && "bg-raise text-white shadow-[inset_2px_0_0_var(--foreground)]")}
    >
      <span className="grid size-[22px] shrink-0 place-items-center border border-primary/45 text-accent-text" aria-hidden>
        <ShieldIcon className="size-3" strokeWidth={1.75} />
      </span>
      Admin
    </Link>
  );
}
