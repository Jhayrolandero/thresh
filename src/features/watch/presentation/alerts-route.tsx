import { notFound } from "next/navigation";
import { connection } from "next/server";

import { parseNetwork } from "@/features/treasury/domain/network";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { watchIntervalMs, watchIntervalPhrase } from "@/features/watch/domain/watch-interval";

import { getServerAlerts, type AlertsFeed as Feed } from "../application/server-alerts";
import { AlertsFeed } from "./alerts-feed";

/** The alert list of the Alerts tab for the address and ?network= of the request. Reads the database per visit. */
export async function AlertsRoute({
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

  let feed: Feed;
  try {
    feed = await getServerAlerts({ address, network });
  } catch {
    return <p className="mt-[22px] text-[13px] text-muted-foreground">Couldn&apos;t load the alerts. Try again in a moment.</p>;
  }
  // Not watched: the banner above already says so.
  if (feed.status === "unwatched") return null;
  const pace = watchIntervalPhrase(watchIntervalMs(process.env.WATCH_INTERVAL_MS));
  return <AlertsFeed alerts={feed.alerts} lastTickAt={feed.lastTickAt} pace={pace} />;
}

export function AlertsSkeleton() {
  return <div className="mt-[22px] h-40 rounded-[10px] border border-border bg-card" aria-busy="true" data-alerts-feed="loading" />;
}
