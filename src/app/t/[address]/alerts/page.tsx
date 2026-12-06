import { Suspense } from "react";

import { MemberOnly } from "@/features/auth/presentation/member-only";
import { TelegramBannerRoute, TelegramBannerSkeleton } from "@/features/telegram/presentation/telegram-banner-route";
import { AlertsRoute, AlertsSkeleton } from "@/features/watch/presentation/alerts-route";

export default function AlertsPage({ params, searchParams }: PageProps<"/t/[address]/alerts">) {
  return (
    <Suspense fallback={<AlertsSkeleton />}>
      <MemberOnly params={params} searchParams={searchParams}>
        <div className="flex flex-col gap-[22px]">
          <Suspense fallback={<TelegramBannerSkeleton />}>
            <TelegramBannerRoute params={params} searchParams={searchParams} />
          </Suspense>
          <Suspense fallback={<AlertsSkeleton />}>
            <AlertsRoute params={params} searchParams={searchParams} />
          </Suspense>
        </div>
      </MemberOnly>
    </Suspense>
  );
}
