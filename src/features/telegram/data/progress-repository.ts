import { and, eq, lt } from "drizzle-orm";

import { telegramAnswerProgress } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { ProgressState, ProgressStore, ProgressTarget } from "../domain/answer-progress-state";

/** A question's progress row is useless after its answer; kept two days, then swept by the next claim (our choice). */
export const PROGRESS_KEEP_MS = 2 * 24 * 60 * 60 * 1000;

const at = (target: ProgressTarget) => and(eq(telegramAnswerProgress.chatId, target.chatId), eq(telegramAnswerProgress.messageId, target.messageId));

function toRow(patch: Partial<ProgressState>) {
  return {
    ...(patch.placeholderId !== undefined ? { placeholderId: patch.placeholderId } : {}),
    ...(patch.lastText !== undefined ? { lastText: patch.lastText } : {}),
    ...(patch.lastEditAt !== undefined ? { lastEditAt: new Date(patch.lastEditAt) } : {}),
    ...(patch.cleared !== undefined ? { cleared: patch.cleared } : {}),
    ...(patch.delivered !== undefined ? { delivered: patch.delivered } : {}),
  };
}

/** The progress message's state in Neon (telegram_answer_progress), so each workflow step sees what the earlier ones did. */
export class ProgressRepository implements ProgressStore {
  constructor(
    private readonly db: TreasuryDb,
    private readonly now: () => number = Date.now,
  ) {}

  async get(target: ProgressTarget): Promise<ProgressState | undefined> {
    const [row] = await this.db.select().from(telegramAnswerProgress).where(at(target));
    if (!row) return undefined;
    return {
      placeholderId: row.placeholderId,
      lastText: row.lastText,
      lastEditAt: row.lastEditAt.getTime(),
      ...(row.cleared ? { cleared: row.cleared } : {}),
      ...(row.delivered ? { delivered: true } : {}),
    };
  }

  async claim(target: ProgressTarget, state: ProgressState): Promise<boolean> {
    await this.db.delete(telegramAnswerProgress).where(lt(telegramAnswerProgress.createdAt, new Date(this.now() - PROGRESS_KEEP_MS)));
    const inserted = await this.db
      .insert(telegramAnswerProgress)
      .values({ chatId: target.chatId, messageId: target.messageId, placeholderId: state.placeholderId, lastText: state.lastText, lastEditAt: new Date(state.lastEditAt), cleared: state.cleared ?? null, delivered: state.delivered ?? false })
      .onConflictDoNothing()
      .returning({ chatId: telegramAnswerProgress.chatId });
    return inserted.length > 0;
  }

  async update(target: ProgressTarget, patch: Partial<ProgressState>): Promise<void> {
    const set = toRow(patch);
    if (Object.keys(set).length === 0) return;
    await this.db.update(telegramAnswerProgress).set(set).where(at(target));
  }
}
