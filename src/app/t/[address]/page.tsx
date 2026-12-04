import { Suspense } from "react";

import { DashboardSkeleton } from "@/features/treasury/presentation/dashboard/dashboard";
import { DashboardRoute } from "@/features/treasury/presentation/dashboard/dashboard-route";

export default function DashboardPage({ params, searchParams }: PageProps<"/t/[address]">) {
  return (
    <Suspense fallback={<DashboardSkeleton />}>
      <DashboardRoute params={params} searchParams={searchParams} />
    </Suspense>
  );
}
