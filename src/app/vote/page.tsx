import { Suspense } from "react";

import { MiniAppEntry } from "@/features/vote-drafts/presentation/mini-app-entry";

export default function MiniAppVotePage({ searchParams }: PageProps<"/vote">) {
  return (
    <Suspense fallback={null}>
      <MiniAppEntry searchParams={searchParams} />
    </Suspense>
  );
}
