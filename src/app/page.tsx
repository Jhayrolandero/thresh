import { Suspense } from "react";
import { connection } from "next/server";

import { readServerSession } from "@/features/auth/application/server-auth";
import { FirstVisitPrompt } from "@/features/shell/presentation/first-visit-prompt";

/** "Ask why" on an alert opens the home chat with ?ask=<text> in the box. The logged-in wallet shows above the chat. */
async function PrefilledHome({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await connection();
  const [ask, session] = await Promise.all([searchParams.then((p) => p.ask), readServerSession()]);
  const account = session ? { wallet: session.wallet, walletName: session.walletName } : null;
  return <FirstVisitPrompt initialDraft={typeof ask === "string" ? ask : undefined} account={account} />;
}

export default function Home({ searchParams }: PageProps<"/">) {
  return (
    <Suspense fallback={<FirstVisitPrompt />}>
      <PrefilledHome searchParams={searchParams} />
    </Suspense>
  );
}
