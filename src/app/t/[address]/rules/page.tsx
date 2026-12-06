import { Suspense } from "react";

import { MemberOnly } from "@/features/auth/presentation/member-only";
import { RulesRoute, RulesSkeleton } from "@/features/rules/presentation/rules-route";

export default function RulesPage({ params, searchParams }: PageProps<"/t/[address]/rules">) {
  return (
    <Suspense fallback={<RulesSkeleton />}>
      <MemberOnly params={params} searchParams={searchParams}>
        <RulesRoute params={params} searchParams={searchParams} />
      </MemberOnly>
    </Suspense>
  );
}
