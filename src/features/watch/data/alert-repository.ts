import { and, desc, eq, gte, inArray } from "drizzle-orm";

import { alerts, squadDrafts, treasuries } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import { draftLink } from "@/features/vote-drafts/domain/vote-draft";

import { RETRY_STATUSES, type NewAlert, type TelegramStatus } from "../domain/alert";

export type StoredAlert = typeof alerts.$inferSelect;
/** An alert with the vote it links to (the draft's transaction and proposal), when it has one. */
export type StoredAlertWithDraft = StoredAlert & { draft: { signature: string | null; proposalPda: string } | null };

/** An alert to store, with the status its Telegram post starts in. */
export type AlertToStore = NewAlert & { telegramStatus: TelegramStatus };

/** What the tick needs from storage; tests use an in-memory one. */
export type AlertStore = {
  /** Stores the alerts that are not stored yet (by dedupe key) and returns only those. */
  insertNew(treasuryId: string, items: AlertToStore[]): Promise<StoredAlert[]>;
  /** Alerts of the treasury made since `sinceMs` whose post to Telegram is still to be tried. */
  awaitingPost(treasuryId: string, sinceMs: number): Promise<StoredAlert[]>;
  markPosted(id: string, messageId: number, chatId: number): Promise<void>;
  setStatus(id: string, status: TelegramStatus): Promise<void>;
};

export class AlertRepository implements AlertStore {
  constructor(private readonly db: TreasuryDb) {}

  async insertNew(treasuryId: string, items: AlertToStore[]): Promise<StoredAlert[]> {
    if (items.length === 0) return [];
    return this.db
      .insert(alerts)
      .values(
        items.map((a) => ({
          treasuryId,
          kind: a.kind,
          dedupeKey: a.dedupeKey,
          title: a.title,
          body: a.body,
          facts: a.facts,
          source: a.source,
          squadDraftId: a.squadDraftId,
          telegramStatus: a.telegramStatus,
        })),
      )
      .onConflictDoNothing({ target: alerts.dedupeKey })
      .returning();
  }

  async awaitingPost(treasuryId: string, sinceMs: number): Promise<StoredAlert[]> {
    return this.db
      .select()
      .from(alerts)
      .where(and(eq(alerts.treasuryId, treasuryId), inArray(alerts.telegramStatus, [...RETRY_STATUSES]), gte(alerts.createdAt, new Date(sinceMs))))
      .orderBy(alerts.createdAt);
  }

  async markPosted(id: string, messageId: number, chatId: number): Promise<void> {
    await this.db.update(alerts).set({ telegramStatus: "posted", telegramMessageId: messageId, telegramChatId: chatId }).where(eq(alerts.id, id));
  }

  async setStatus(id: string, status: TelegramStatus): Promise<void> {
    await this.db.update(alerts).set({ telegramStatus: status }).where(eq(alerts.id, id));
  }

  /**
   * The treasury whose alert was posted as this message of this chat, among the given treasuries (the ones
   * the chat follows). Message ids are only unique within a chat, so both are matched; an alert posted
   * before the chat was kept matches nothing (the caller falls back to reading the replied text).
   */
  async treasuryOfPost(chatId: number, messageId: number, treasuryIds: readonly string[]): Promise<string | null> {
    if (treasuryIds.length === 0) return null;
    const [row] = await this.db
      .select({ treasuryId: alerts.treasuryId })
      .from(alerts)
      .where(and(eq(alerts.telegramChatId, chatId), eq(alerts.telegramMessageId, messageId), eq(alerts.telegramStatus, "posted"), inArray(alerts.treasuryId, [...treasuryIds])))
      .limit(1);
    return row?.treasuryId ?? null;
  }

  /** The link to a stored draft vote on Solana Explorer (on its treasury's network); null when the draft is gone. */
  async draftUrl(squadDraftId: string): Promise<string | null> {
    const [row] = await this.db
      .select({ signature: squadDrafts.signature, proposalPda: squadDrafts.proposalPda, network: treasuries.network })
      .from(squadDrafts)
      .innerJoin(treasuries, eq(squadDrafts.treasuryId, treasuries.id))
      .where(eq(squadDrafts.id, squadDraftId));
    // A suggestion no member has created has no proposal yet: its link is its page in the app (see process-treasury).
    return row && row.proposalPda ? draftLink(row.signature, row.proposalPda, row.network) : null;
  }

  /** The treasury's alerts made since `sinceMs`, newest first, at most `limit`: a read for the chat, nothing is changed. */
  async listSince(treasuryId: string, sinceMs: number, limit: number): Promise<StoredAlert[]> {
    return this.db
      .select()
      .from(alerts)
      .where(and(eq(alerts.treasuryId, treasuryId), gte(alerts.createdAt, new Date(sinceMs))))
      .orderBy(desc(alerts.createdAt), desc(alerts.id))
      .limit(limit);
  }

  /** The newest alerts of a treasury, newest first, each with the draft vote it links to. */
  async listWithDrafts(treasuryId: string, limit: number): Promise<StoredAlertWithDraft[]> {
    const rows = await this.db
      .select({ alert: alerts, signature: squadDrafts.signature, proposalPda: squadDrafts.proposalPda })
      .from(alerts)
      .leftJoin(squadDrafts, eq(alerts.squadDraftId, squadDrafts.id))
      .where(eq(alerts.treasuryId, treasuryId))
      .orderBy(desc(alerts.createdAt), desc(alerts.id))
      .limit(limit);
    return rows.map((r) => ({ ...r.alert, draft: r.proposalPda ? { signature: r.signature, proposalPda: r.proposalPda } : null }));
  }
}

/** Storage that lives for one process (tests), with the same dedupe rule. */
export function memoryAlertStore(now: () => number = Date.now): AlertStore & { rows: StoredAlert[] } {
  const rows: StoredAlert[] = [];
  const set = (id: string, change: Partial<StoredAlert>) => {
    const row = rows.find((r) => r.id === id);
    if (row) Object.assign(row, change);
  };
  return {
    rows,
    async insertNew(treasuryId, items) {
      const stored: StoredAlert[] = [];
      for (const a of items) {
        if (rows.some((r) => r.dedupeKey === a.dedupeKey)) continue;
        const row: StoredAlert = {
          id: crypto.randomUUID(),
          treasuryId,
          kind: a.kind,
          dedupeKey: a.dedupeKey,
          title: a.title,
          body: a.body,
          facts: a.facts,
          source: a.source,
          squadDraftId: a.squadDraftId,
          createdAt: new Date(now()),
          telegramMessageId: null,
          telegramChatId: null,
          telegramStatus: a.telegramStatus,
        };
        rows.push(row);
        stored.push({ ...row });
      }
      return stored;
    },
    async awaitingPost(treasuryId, sinceMs) {
      return rows
        .filter((r) => r.treasuryId === treasuryId && RETRY_STATUSES.includes(r.telegramStatus) && r.createdAt.getTime() >= sinceMs)
        .map((r) => ({ ...r }));
    },
    async markPosted(id, messageId, chatId) {
      set(id, { telegramStatus: "posted", telegramMessageId: messageId, telegramChatId: chatId });
    },
    async setStatus(id, status) {
      set(id, { telegramStatus: status });
    },
  };
}
