import { Suspense } from "react";

import { WatchedTreasuries, WatchedTreasuriesSkeleton } from "./watched-treasuries";

/** The 256px treasuries list; the status bar's Sidebar toggle shows and hides it. */
export function AppSidebar() {
  return (
    <nav aria-label="Treasuries" className="flex w-64 shrink-0 flex-col gap-0.5 border-r border-border px-2 py-6">
      <h2 className="px-3 pb-3 font-mono text-[11px] font-normal tracking-[0.08em] text-dim uppercase">Treasuries</h2>
      <Suspense fallback={<WatchedTreasuriesSkeleton />}>
        <WatchedTreasuries />
      </Suspense>
    </nav>
  );
}
