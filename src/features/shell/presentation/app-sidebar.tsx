import { Suspense } from "react";
import Link from "next/link";
import { PlusIcon } from "lucide-react";

import { AdminSidebarEntry } from "@/features/ops/presentation/admin-sidebar-entry";
import { OperatorSidebar, OperatorSidebarSkeleton } from "@/features/ops/presentation/operator-sidebar";
import { SidebarSwitch } from "@/features/ops/presentation/sidebar-switch";

import { SidebarToggle } from "./sidebar-toggle";
import { SidebarHeading, WatchedTreasuries, WatchedTreasuriesSkeleton } from "./watched-treasuries";

/** The 256px sidebar: the treasuries list, or on /admin (for operators) the operator's section links. */
export function AppSidebar() {
  const normal = <TreasuriesSidebar />;
  return (
    <SidebarSwitch
      normal={normal}
      operator={
        <Suspense fallback={<OperatorSidebarSkeleton />}>
          <OperatorSidebar fallback={normal} />
        </Suspense>
      }
    />
  );
}

/** The treasuries list. Beside its first heading: + (new treasury) and the toggle that hides the sidebar. */
function TreasuriesSidebar() {
  const actions = (
    <>
      <Link
          href="/"
          aria-label="New treasury"
          title="New treasury"
          className="grid size-7 shrink-0 place-items-center text-muted-foreground outline-none hover:bg-raise hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          <PlusIcon className="size-4" strokeWidth={1.75} aria-hidden />
      </Link>
      <SidebarToggle />
    </>
  );
  return (
    <nav aria-label="Treasuries" className="flex w-64 shrink-0 flex-col gap-0.5 border-r border-border px-2 py-6">
      <Suspense
        fallback={
          <>
            <SidebarHeading actions={actions}>Treasuries</SidebarHeading>
            <WatchedTreasuriesSkeleton />
          </>
        }
      >
        <WatchedTreasuries actions={actions} />
      </Suspense>
      <Suspense fallback={null}>
        <AdminSidebarEntry />
      </Suspense>
    </nav>
  );
}
