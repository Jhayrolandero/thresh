import { notFound } from "next/navigation";
import { connection } from "next/server";

import { parseNetwork } from "@/features/treasury/domain/network";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { readHistoryPage } from "../application/server-history";
import { HistoryView } from "./history-view";

/** The History tab for the address and ?network= of the request. Members only (the page wraps it in MemberOnly; the read checks again). */
export async function HistoryRoute({
  params,
  searchParams,
}: {
  params: Promise<{ address: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { address } = await params;
  if (!isSolanaAddress(address)) notFound();
  const network = parseNetwork((await searchParams).network);
  await connection();

  let result: Awaited<ReturnType<typeof readHistoryPage>>;
  try {
    result = await readHistoryPage({ address, network });
  } catch {
    return <p className="text-[13px] text-muted-foreground">Couldn&apos;t load the history. Try again in a moment.</p>;
  }
  if (result.status !== "ok") return null;
  return <HistoryView address={address} network={network} initial={result.page} />;
}

export function HistorySkeleton() {
  return <div className="h-72 border border-border bg-card" aria-busy="true" data-history="loading" />;
}
