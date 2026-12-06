import { Suspense } from "react";

import { VoteRoute, VoteSkeleton } from "@/features/vote-drafts/presentation/vote-route";

export default function VotePage({ params, searchParams }: PageProps<"/t/[address]/votes/[draftId]">) {
  return (
    <Suspense fallback={<VoteSkeleton />}>
      <VoteRoute params={params} searchParams={searchParams} />
    </Suspense>
  );
}
