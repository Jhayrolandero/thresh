import { Suspense } from "react";

import { RulesRoute, RulesSkeleton } from "@/features/rules/presentation/rules-route";

export default function RulesPage({ params, searchParams }: PageProps<"/t/[address]/rules">) {
  return (
    <Suspense fallback={<RulesSkeleton />}>
      <RulesRoute params={params} searchParams={searchParams} />
    </Suspense>
  );
}
