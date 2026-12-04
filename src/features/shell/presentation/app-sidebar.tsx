import { Suspense } from "react";
import Link from "next/link";
import { PlusIcon } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { LogoMark } from "./logo-mark";
import { WatchedTreasuries, WatchedTreasuriesSkeleton } from "./watched-treasuries";

export function AppSidebar() {
  return (
    <aside className="flex w-[248px] shrink-0 flex-col gap-3.5 border-r border-sidebar-border bg-sidebar px-3 py-3.5">
      <div className="flex items-center gap-2.5 px-1.5 pt-0.5 pb-1.5">
        <LogoMark />
        <span className="text-[15px] font-bold">Treasury Steward</span>
      </div>
      <Link
        href="/"
        className={cn(buttonVariants({ variant: "outline" }), "w-full justify-start gap-2 border-input bg-secondary")}
      >
        <PlusIcon />
        New treasury
      </Link>
      <section className="flex flex-col gap-0.5">
        <h2 className="px-2.5 py-1.5 font-mono text-[11px] font-normal tracking-[0.06em] text-dim uppercase">
          Treasuries
        </h2>
        <Suspense fallback={<WatchedTreasuriesSkeleton />}>
          <WatchedTreasuries />
        </Suspense>
      </section>
    </aside>
  );
}
