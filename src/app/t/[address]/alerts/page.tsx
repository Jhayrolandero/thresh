import { Suspense } from "react";

import { EmptyState } from "@/features/shell/presentation/empty-state";
import { TelegramBannerRoute, TelegramBannerSkeleton } from "@/features/telegram/presentation/telegram-banner-route";

export default function AlertsPage({ params, searchParams }: PageProps<"/t/[address]/alerts">) {
  return (
    <div className="flex flex-col py-6">
      <Suspense fallback={<TelegramBannerSkeleton />}>
        <TelegramBannerRoute params={params} searchParams={searchParams} />
      </Suspense>
      <EmptyState />
    </div>
  );
}
