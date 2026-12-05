import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { agoText } from "@/features/watch/domain/ago";
import { ALERT_KIND_LABEL, type AlertKind, type TelegramStatus } from "@/features/watch/domain/alert";

import type { DraftRow, EventRow, FailedPostRow, TelegramLinkRow, UserRow, WatchLoopRow } from "../data/ops-repository";
import { activityLine, actorText, treasuryName } from "../domain/activity";
import { dateText } from "../domain/format";
import { leaseState, type LeaseState } from "../domain/lease";
import { retryNote, triesOf, canRetryPost } from "../domain/post-retry";

/**
 * What the admin sections show, as plain strings and numbers: the time words ("4 min ago") are worked out
 * here, on the server, from one clock, so the page does not need a timer to be right.
 */

export type EventView = { id: string; ago: string; actor: string; line: string; treasury: string };
export const eventView = (e: EventRow, nowMs: number): EventView => ({
  id: e.id,
  ago: agoText(e.createdAt.getTime(), nowMs),
  actor: actorText(e),
  line: activityLine(e),
  treasury: e.treasury ? treasuryName(e.treasury) : "—",
});

export type UserView = {
  wallet: string;
  short: string;
  firstSeen: string;
  lastSeen: string;
  logins: number;
  /** "3 · Jito Foundation", or "0". */
  edited: string;
  rulesAdded: number;
  telegramGroups: number;
  lastActions: EventView[];
};
export const userView = (u: UserRow, nowMs: number): UserView => ({
  wallet: u.wallet,
  short: shortenAddress(u.wallet),
  firstSeen: dateText(u.firstSeenAt.getTime()),
  lastSeen: agoText(u.lastSeenAt.getTime(), nowMs),
  logins: u.loginCount,
  edited: u.treasuriesEdited.count === 0 ? "0" : `${u.treasuriesEdited.count}${u.treasuriesEdited.latest ? ` · ${treasuryName(u.treasuriesEdited.latest)}` : ""}`,
  rulesAdded: u.rulesAdded,
  telegramGroups: u.telegramGroups,
  lastActions: u.lastActions.map((e) => eventView(e, nowMs)),
});

export type WatchRowView = {
  treasuryId: string;
  name: string;
  address: string;
  network: string;
  lastCheck: string;
  lastError: string | null;
  lease: LeaseState;
};
export const watchRowView = (r: WatchLoopRow, nowMs: number): WatchRowView => ({
  treasuryId: r.treasuryId,
  name: treasuryName(r),
  address: r.address,
  network: r.network,
  lastCheck: r.lastTickAt ? agoText(r.lastTickAt.getTime(), nowMs) : "Never",
  lastError: r.lastError,
  lease: leaseState(r.leaseUntil, nowMs),
});

export type AlertCountsView = { pending: number; failed: number; posted: number; notLinked: number };
export function alertCountsView(counts: Map<TelegramStatus, number>): AlertCountsView {
  const n = (s: TelegramStatus) => counts.get(s) ?? 0;
  return { pending: n("pending"), failed: n("failed_1") + n("failed_2") + n("failed_3"), posted: n("posted"), notLinked: n("not_linked") };
}

export type FailedPostView = { id: string; treasury: string; alert: string; tries: string; age: string; canRetry: boolean; note: string | null };
export function failedPostView(r: FailedPostRow, nowMs: number): FailedPostView {
  const candidate = { status: r.status, createdAtMs: r.createdAt.getTime(), linked: r.linked };
  return {
    id: r.id,
    treasury: treasuryName(r.treasury),
    alert: `${ALERT_KIND_LABEL[r.kind as AlertKind] ?? r.kind} · ${r.title}`,
    tries: `${triesOf(r.status) ?? "?"} of 3`,
    age: agoText(r.createdAt.getTime(), nowMs),
    canRetry: canRetryPost(candidate, nowMs),
    note: retryNote(candidate, nowMs),
  };
}

export type LinkView = { group: string; treasury: string; since: string };
export const linkView = (r: TelegramLinkRow): LinkView => ({ group: r.chatTitle, treasury: treasuryName(r.treasury), since: dateText(r.linkedAt.getTime()) });

export type DraftView = { treasury: string; network: string; rule: string; age: string; status: string };
export const draftView = (r: DraftRow, nowMs: number): DraftView => ({
  treasury: treasuryName(r.treasury),
  network: r.network,
  rule: r.ruleText ?? "—",
  age: agoText(r.createdAt.getTime(), nowMs),
  status: r.status,
});
