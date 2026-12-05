import { Suspense } from "react";

import { AdminSidebarEntry } from "@/features/ops/presentation/admin-sidebar-entry";

import { SidebarHeading, WatchedTreasuries, WatchedTreasuriesSkeleton } from "./watched-treasuries";

/** The 256px treasuries list; the status bar's Sidebar toggle shows and hides it. */
export function AppSidebar() {
  return (
    <nav aria-label="Treasuries" className="flex w-64 shrink-0 flex-col gap-0.5 border-r border-border px-2 py-6">
      <Suspense
        fallback={
          <>
            <SidebarHeading>Treasuries</SidebarHeading>
            <WatchedTreasuriesSkeleton />
          </>
        }
      >
        <WatchedTreasuries />
      </Suspense>
      <Suspense fallback={null}>
        <AdminSidebarEntry />
      </Suspense>
    </nav>
  );
}
