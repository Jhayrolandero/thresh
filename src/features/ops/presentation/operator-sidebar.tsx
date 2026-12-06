import type { ReactNode } from "react";
import Link from "next/link";
import { ArrowLeftIcon } from "lucide-react";
import { connection } from "next/server";

import { SidebarToggle } from "@/features/shell/presentation/sidebar-toggle";
import { SidebarHeading } from "@/features/shell/presentation/watched-treasuries";

import { readAdminWallet } from "../application/server-admin";
import { AdminNavLinks } from "./admin-nav-links";

const NAV = "flex w-64 shrink-0 flex-col gap-0.5 border-r border-border px-2 py-6";

/** Neutral while the session is read: nothing but the toggle, so no section name is sent before the admin check. */
export function OperatorSidebarSkeleton() {
  return (
    <nav aria-label="Operator" aria-busy="true" className={NAV}>
      <SidebarHeading actions={<SidebarToggle />}>{null}</SidebarHeading>
    </nav>
  );
}

/**
 * The operator sidebar for /admin. The admin check runs here on the server: anyone who is not an
 * operator gets `fallback` (the normal treasuries sidebar) and none of the section names are rendered.
 */
export async function OperatorSidebar({ fallback }: { fallback: ReactNode }) {
  await connection();
  if ((await readAdminWallet()) === null) return fallback;
  return (
    <nav aria-label="Operator" className={NAV}>
      <SidebarHeading actions={<SidebarToggle />}>Operator</SidebarHeading>
      <Link href="/" className="flex h-[38px] items-center gap-2.5 px-3 text-[13.5px] text-[#d4d4d4] hover:bg-raise hover:text-white">
        <ArrowLeftIcon className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden />
        Back to Thresh
      </Link>
      <AdminNavLinks />
    </nav>
  );
}
