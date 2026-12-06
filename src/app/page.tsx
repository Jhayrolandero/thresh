import { Suspense } from "react";
import { connection } from "next/server";

import { FirstVisitPrompt } from "@/features/shell/presentation/first-visit-prompt";

/** "Ask why" on an alert opens the home chat with ?ask=<text> in the box. */
async function PrefilledHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const { ask } = await searchParams;
  return <FirstVisitPrompt initialDraft={typeof ask === "string" ? ask : undefined} />;
}

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<FirstVisitPrompt />}>
      <PrefilledHome searchParams={searchParams} />
    </Suspense>
  );
}
