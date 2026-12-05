import "server-only";

import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { AlertRepository } from "../data/alert-repository";
import { WatchStateRepository } from "../data/watch-state-repository";
import { toAlertView, type AlertView } from "../domain/alert-view";

export type AlertsFeed = { status: "unwatched" } | { status: "ok"; alerts: AlertView[]; lastTickAt: number | null };

/** How many alerts the Alerts tab lists. */
export const ALERTS_LISTED = 50;
/** How many "What Thresh noticed" shows. */
export const DASHBOARD_ALERTS_LISTED = 5;

/** A watched treasury's newest alerts and when Thresh last checked it; "unwatched" when it is not watched. */
export async function getServerAlerts(target: { address: string; network: SolanaNetwork }, limit = ALERTS_LISTED): Promise<AlertsFeed> {
  const db = createServerDb();
  const treasury = await new TreasuryRepository(db).get(target.address, target.network);
  if (!treasury) return { status: "unwatched" };
  const [rows, state] = await Promise.all([new AlertRepository(db).listWithDrafts(treasury.id, limit), new WatchStateRepository(db).get(treasury.id)]);
  return { status: "ok", alerts: rows.map((row) => toAlertView(row, target.network)), lastTickAt: state?.lastTickAt?.getTime() ?? null };
}

/** An alert as the chat reads it: what it was, its stored explanation, when it was made. */
export type AlertHistoryItem = Pick<AlertView, "kind" | "title" | "body" | "createdAt">;

/** A watched treasury's alerts made since `sinceMs`, newest first; null when it is not watched. A read: nothing is stored or posted. */
export async function getAlertHistory(target: { address: string; network: SolanaNetwork }, sinceMs: number, limit: number): Promise<AlertHistoryItem[] | null> {
  const db = createServerDb();
  const treasury = await new TreasuryRepository(db).get(target.address, target.network);
  if (!treasury) return null;
  const rows = await new AlertRepository(db).listSince(treasury.id, sinceMs, limit);
  return rows.map((row) => ({ kind: row.kind, title: row.title, body: row.body, createdAt: row.createdAt.getTime() }));
}

/** The newest alerts for the dashboard; null when the treasury is not watched or the database can't be read (the dashboard then falls back to its own payments list). */
export async function getLatestAlerts(target: { address: string; network: SolanaNetwork }, limit = DASHBOARD_ALERTS_LISTED): Promise<AlertView[] | null> {
  try {
    const feed = await getServerAlerts(target, limit);
    return feed.status === "ok" ? feed.alerts : null;
  } catch {
    return null;
  }
}

/** When Thresh last checked a treasury (unix milliseconds); null when it has not yet, or the database can't be read. */
export async function getLastCheckedAt(target: { address: string; network: SolanaNetwork }): Promise<number | null> {
  try {
    const db = createServerDb();
    const treasury = await new TreasuryRepository(db).get(target.address, target.network);
    if (!treasury) return null;
    return (await new WatchStateRepository(db).get(treasury.id))?.lastTickAt?.getTime() ?? null;
  } catch {
    return null;
  }
}
