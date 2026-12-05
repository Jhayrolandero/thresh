import { and, count, desc, eq, ilike, inArray, isNotNull, lte, sql } from "drizzle-orm";

import {
  activityEvents,
  alerts,
  appUsers,
  rules,
  squadDrafts,
  telegramActions,
  telegramLinks,
  treasuries,
  watchState,
} from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { TelegramStatus } from "@/features/watch/domain/alert";

import { ACTIVITY_FILTERS, ACTIVITY_PAGE_SIZE, EDIT_ACTIONS, LAST_ACTIONS_PER_USER, type ActivityAction, type ActivityFilterId } from "../domain/activity";

const DAY_MS = 24 * 60 * 60 * 1000;
const WEEK_MS = 7 * DAY_MS;
/** Each of the lists under a section's counts. */
const SHORT_LIST_LIMIT = 10;
const LONG_LIST_LIMIT = 200;

export type TreasuryRef = { label: string | null; address: string };
export type EventRow = {
  id: string;
  wallet: string | null;
  telegramUserId: number | null;
  action: ActivityAction;
  detail: string | null;
  createdAt: Date;
  treasury: TreasuryRef | null;
};
export type UserTiles = { total: number; active24h: number; newThisWeek: number; treasuriesWatched: number };
export type UserRow = {
  wallet: string;
  firstSeenAt: Date;
  lastSeenAt: Date;
  loginCount: number;
  /** How many treasuries this wallet has changed, and the newest of them. */
  treasuriesEdited: { count: number; latest: TreasuryRef | null };
  rulesAdded: number;
  telegramGroups: number;
  lastActions: EventRow[];
};
export type UsersPage = { rows: UserRow[]; /** How many wallets match the search (not just this page). */ matching: number };
export type ActivityPage = { rows: EventRow[]; hasMore: boolean };
export type WatchLoopRow = {
  treasuryId: string;
  address: string;
  network: SolanaNetwork;
  label: string | null;
  lastTickAt: Date | null;
  lastError: string | null;
  leaseUntil: Date | null;
};
export type FailedPostRow = { id: string; treasury: TreasuryRef; kind: string; title: string; status: TelegramStatus; createdAt: Date; linked: boolean };
export type TelegramLinkRow = { chatTitle: string; treasury: TreasuryRef; linkedAt: Date };
export type DraftRow = { treasury: TreasuryRef; network: SolanaNetwork; ruleText: string | null; createdAt: Date; status: string };
export type RetryCandidateRow = { status: TelegramStatus; createdAt: Date; linked: boolean };

const iso = (ms: number) => new Date(ms).toISOString();
const inList = (values: readonly string[]) => sql.join(values.map((v) => sql`${v}`), sql`, `);
/** The search is text to find, not a pattern: % and _ (and the escape character) match themselves. */
const escapeLike = (text: string) => text.replace(/[\\%_]/g, (c) => `\\${c}`);
const num = (column: ReturnType<typeof sql>) => column.mapWith(Number);

/** The operator page's reads: grouped counts and short lists, one statement each (no query per row). */
export class OpsRepository {
  constructor(private readonly db: TreasuryDb) {}

  async userTiles(nowMs: number): Promise<UserTiles> {
    const [users] = await this.db
      .select({
        total: count(),
        active24h: num(sql`count(*) filter (where ${appUsers.lastSeenAt} >= ${iso(nowMs - DAY_MS)}::timestamptz)`),
        newThisWeek: num(sql`count(*) filter (where ${appUsers.firstSeenAt} >= ${iso(nowMs - WEEK_MS)}::timestamptz)`),
      })
      .from(appUsers);
    const [watched] = await this.db.select({ n: count() }).from(treasuries);
    return { total: users.total, active24h: users.active24h, newThisWeek: users.newThisWeek, treasuriesWatched: watched.n };
  }

  /**
   * One page of the wallets that match the search (a piece of the address, any case; none: everyone),
   * most recently seen first, with their counts and last actions: five statements in all, however many wallets.
   */
  async listUsers({ search, page, pageSize }: { search: string; page: number; pageSize: number }): Promise<UsersPage> {
    const match = search ? ilike(appUsers.wallet, `%${escapeLike(search)}%`) : undefined;
    const [{ matching }] = await this.db.select({ matching: count() }).from(appUsers).where(match);
    const users = await this.db
      .select()
      .from(appUsers)
      .where(match)
      .orderBy(desc(appUsers.lastSeenAt), appUsers.wallet)
      .limit(pageSize)
      .offset((page - 1) * pageSize);
    if (users.length === 0) return { rows: [], matching };
    const wallets = users.map((u) => u.wallet);

    const totals = await this.db
      .select({
        wallet: activityEvents.wallet,
        edited: num(sql`count(distinct ${activityEvents.treasuryId}) filter (where ${activityEvents.action} in (${inList(EDIT_ACTIONS)}))`),
        rulesAdded: num(sql`count(*) filter (where ${activityEvents.action} = 'rule_add')`),
        groups: num(sql`count(*) filter (where ${activityEvents.action} = 'telegram_link')`),
      })
      .from(activityEvents)
      .where(inArray(activityEvents.wallet, wallets))
      .groupBy(activityEvents.wallet);
    const totalsOf = new Map(totals.map((t) => [t.wallet, t]));

    const latestEdits = await this.db
      .selectDistinctOn([activityEvents.wallet], { wallet: activityEvents.wallet, label: treasuries.label, address: treasuries.address })
      .from(activityEvents)
      .innerJoin(treasuries, eq(activityEvents.treasuryId, treasuries.id))
      .where(and(inArray(activityEvents.wallet, wallets), inArray(activityEvents.action, [...EDIT_ACTIONS])))
      .orderBy(activityEvents.wallet, desc(activityEvents.createdAt));
    const latestOf = new Map(latestEdits.map((e) => [e.wallet, { label: e.label, address: e.address }]));

    const lastActions = await this.lastActionsOf(wallets);
    const rows = users.map((u) => ({
      wallet: u.wallet,
      firstSeenAt: u.firstSeenAt,
      lastSeenAt: u.lastSeenAt,
      loginCount: u.loginCount,
      treasuriesEdited: { count: totalsOf.get(u.wallet)?.edited ?? 0, latest: latestOf.get(u.wallet) ?? null },
      rulesAdded: totalsOf.get(u.wallet)?.rulesAdded ?? 0,
      telegramGroups: totalsOf.get(u.wallet)?.groups ?? 0,
      lastActions: lastActions.get(u.wallet) ?? [],
    }));
    return { rows, matching };
  }

  /** The latest few actions of each wallet, newest first, in one windowed statement. */
  private async lastActionsOf(wallets: string[]): Promise<Map<string, EventRow[]>> {
    const ranked = this.db
      .select({
        id: activityEvents.id,
        wallet: activityEvents.wallet,
        telegramUserId: activityEvents.telegramUserId,
        action: activityEvents.action,
        detail: activityEvents.detail,
        createdAt: activityEvents.createdAt,
        label: treasuries.label,
        address: treasuries.address,
        rank: sql<number>`row_number() over (partition by ${activityEvents.wallet} order by ${activityEvents.createdAt} desc, ${activityEvents.id} desc)`.mapWith(Number).as("rank"),
      })
      .from(activityEvents)
      .leftJoin(treasuries, eq(activityEvents.treasuryId, treasuries.id))
      .where(inArray(activityEvents.wallet, wallets))
      .as("ranked");
    const rows = await this.db.select().from(ranked).where(lte(ranked.rank, LAST_ACTIONS_PER_USER)).orderBy(ranked.wallet, ranked.rank);
    const byWallet = new Map<string, EventRow[]>();
    for (const row of rows) {
      if (!row.wallet) continue;
      const list = byWallet.get(row.wallet) ?? [];
      list.push(toEvent(row));
      byWallet.set(row.wallet, list);
    }
    return byWallet;
  }

  /** One page of the feed, newest first. `page` counts from 1. */
  async listActivity(filter: ActivityFilterId, page: number): Promise<ActivityPage> {
    const actions = ACTIVITY_FILTERS.find((f) => f.id === filter)?.actions ?? ACTIVITY_FILTERS[0].actions;
    const rows = await this.db
      .select({
        id: activityEvents.id,
        wallet: activityEvents.wallet,
        telegramUserId: activityEvents.telegramUserId,
        action: activityEvents.action,
        detail: activityEvents.detail,
        createdAt: activityEvents.createdAt,
        label: treasuries.label,
        address: treasuries.address,
      })
      .from(activityEvents)
      .leftJoin(treasuries, eq(activityEvents.treasuryId, treasuries.id))
      .where(inArray(activityEvents.action, [...actions]))
      .orderBy(desc(activityEvents.createdAt), desc(activityEvents.id))
      .limit(ACTIVITY_PAGE_SIZE + 1)
      .offset((Math.max(1, page) - 1) * ACTIVITY_PAGE_SIZE);
    return { rows: rows.slice(0, ACTIVITY_PAGE_SIZE).map(toEvent), hasMore: rows.length > ACTIVITY_PAGE_SIZE };
  }

  /** Every watched treasury with what the loop last saw of it. */
  async watchLoop(): Promise<WatchLoopRow[]> {
    return this.db
      .select({
        treasuryId: treasuries.id,
        address: treasuries.address,
        network: treasuries.network,
        label: treasuries.label,
        lastTickAt: watchState.lastTickAt,
        lastError: watchState.lastError,
        leaseUntil: watchState.leaseUntil,
      })
      .from(treasuries)
      .leftJoin(watchState, eq(watchState.treasuryId, treasuries.id))
      .orderBy(desc(treasuries.createdAt))
      .limit(LONG_LIST_LIMIT);
  }

  /** How many alerts are in each place on their way to Telegram. */
  async alertStatusCounts(): Promise<Map<TelegramStatus, number>> {
    const rows = await this.db.select({ status: alerts.telegramStatus, n: count() }).from(alerts).groupBy(alerts.telegramStatus);
    return new Map(rows.map((r) => [r.status, r.n]));
  }

  /** The newest posts that failed (any try count), with whether their treasury still has a group. */
  async newestFailedPosts(): Promise<FailedPostRow[]> {
    const rows = await this.db
      .select({
        id: alerts.id,
        kind: alerts.kind,
        title: alerts.title,
        status: alerts.telegramStatus,
        createdAt: alerts.createdAt,
        label: treasuries.label,
        address: treasuries.address,
        linkId: telegramLinks.id,
      })
      .from(alerts)
      .innerJoin(treasuries, eq(alerts.treasuryId, treasuries.id))
      .leftJoin(telegramLinks, eq(telegramLinks.treasuryId, alerts.treasuryId))
      .where(inArray(alerts.telegramStatus, ["failed_1", "failed_2", "failed_3"]))
      .orderBy(desc(alerts.createdAt))
      .limit(SHORT_LIST_LIMIT);
    return rows.map((r) => ({ id: r.id, treasury: { label: r.label, address: r.address }, kind: r.kind, title: r.title, status: r.status, createdAt: r.createdAt, linked: r.linkId !== null }));
  }

  /** What a retry needs to know about one alert; null when it is gone. */
  async retryCandidate(alertId: string): Promise<RetryCandidateRow | null> {
    const [row] = await this.db
      .select({ status: alerts.telegramStatus, createdAt: alerts.createdAt, linkId: telegramLinks.id })
      .from(alerts)
      .leftJoin(telegramLinks, eq(telegramLinks.treasuryId, alerts.treasuryId))
      .where(eq(alerts.id, alertId));
    return row ? { status: row.status, createdAt: row.createdAt, linked: row.linkId !== null } : null;
  }

  async telegramLinks(): Promise<TelegramLinkRow[]> {
    const rows = await this.db
      .select({ chatTitle: telegramLinks.chatTitle, linkedAt: telegramLinks.linkedAt, label: treasuries.label, address: treasuries.address })
      .from(telegramLinks)
      .innerJoin(treasuries, eq(telegramLinks.treasuryId, treasuries.id))
      .orderBy(desc(telegramLinks.linkedAt))
      .limit(LONG_LIST_LIMIT);
    return rows.map((r) => ({ chatTitle: r.chatTitle, linkedAt: r.linkedAt, treasury: { label: r.label, address: r.address } }));
  }

  /** Proposed changes waiting for an admin's Save, and those that ran out of time unanswered. */
  async telegramActionCounts(nowMs: number): Promise<{ pending: number; expired: number }> {
    const [row] = await this.db
      .select({
        pending: num(sql`count(*) filter (where ${telegramActions.status} = 'pending' and ${telegramActions.expiresAt} > ${iso(nowMs)}::timestamptz)`),
        expired: num(sql`count(*) filter (where ${telegramActions.status} = 'expired' or (${telegramActions.status} = 'pending' and ${telegramActions.expiresAt} <= ${iso(nowMs)}::timestamptz))`),
      })
      .from(telegramActions);
    return row;
  }

  async draftStatusCounts(): Promise<Map<string, number>> {
    const rows = await this.db.select({ status: squadDrafts.status, n: count() }).from(squadDrafts).groupBy(squadDrafts.status);
    return new Map(rows.map((r) => [r.status, r.n]));
  }

  async recentDrafts(): Promise<DraftRow[]> {
    const rows = await this.db
      .select({ status: squadDrafts.status, createdAt: squadDrafts.createdAt, network: treasuries.network, label: treasuries.label, address: treasuries.address, ruleText: rules.text })
      .from(squadDrafts)
      .innerJoin(treasuries, eq(squadDrafts.treasuryId, treasuries.id))
      .leftJoin(rules, eq(squadDrafts.ruleId, rules.id))
      .orderBy(desc(squadDrafts.createdAt))
      .limit(SHORT_LIST_LIMIT);
    return rows.map((r) => ({ treasury: { label: r.label, address: r.address }, network: r.network, ruleText: r.ruleText, createdAt: r.createdAt, status: r.status }));
  }

  /** A treasury's lease row; null when the loop has never touched it. */
  async leaseOf(treasuryId: string): Promise<{ leaseUntil: Date | null } | null> {
    const [row] = await this.db.select({ leaseUntil: watchState.leaseUntil }).from(watchState).where(eq(watchState.treasuryId, treasuryId));
    return row ?? null;
  }

  /** Whether a treasury has a Telegram group (the e2e checks this before running a tick). */
  async isLinked(treasuryId: string): Promise<boolean> {
    const [row] = await this.db.select({ id: telegramLinks.id }).from(telegramLinks).where(and(eq(telegramLinks.treasuryId, treasuryId), isNotNull(telegramLinks.id)));
    return row !== undefined;
  }
}

function toEvent(row: { id: string; wallet: string | null; telegramUserId: number | null; action: ActivityAction; detail: string | null; createdAt: Date; label: string | null; address: string | null }): EventRow {
  return {
    id: row.id,
    wallet: row.wallet,
    telegramUserId: row.telegramUserId,
    action: row.action,
    detail: row.detail,
    createdAt: row.createdAt,
    treasury: row.address === null ? null : { label: row.label, address: row.address },
  };
}
