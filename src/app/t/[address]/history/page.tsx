import { Suspense } from "react";

import { MemberOnly } from "@/features/auth/presentation/member-only";
import { HistoryRoute, HistorySkeleton } from "@/features/history/presentation/history-route";

export default function HistoryPage({ params, searchParams }: PageProps<"/t/[address]/history">) {
  return (
    <Suspense fallback={<HistorySkeleton />}>
      <MemberOnly params={params} searchParams={searchParams}>
        <HistoryRoute params={params} searchParams={searchParams} />
      </MemberOnly>
    </Suspense>
  );
}
