import { and, asc, desc, eq, exists, ne, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { OnboardOutcome, OnboardStep } from "@/features/agent/domain/onboarding";
import { chatMessages, chatThreads } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { type ChatVoteCard, type MessageStatus, type SavedMessage, type SavedThread } from "../domain/side-chat";

/** The newest messages a thread read returns: a side chat is a short conversation, not an archive. */
export const MAX_LOADED_MESSAGES = 100;

/** The most threads the list returns: a short list of recent conversations, not an archive. */
export const MAX_LISTED_THREADS = 30;

/** A thread of the list: its first question is the title (see threadTitle). */
export type ListedThread = { id: string; updatedAt: Date; firstQuestion: string | null };

/** What Thresh's message saves when a turn ends. */
export type SavedAnswer = {
  text: string;
  steps: OnboardStep[];
  outcome: OnboardOutcome | null;
  votes: ChatVoteCard[];
  durationMs: number;
  status: MessageStatus;
};

type Treasury = { address: string; network: SolanaNetwork };

/** The WHERE of a wallet's threads about a treasury. */
const belongsTo = (wallet: string, treasury: Treasury) => [eq(chatThreads.wallet, wallet), eq(chatThreads.address, treasury.address), eq(chatThreads.network, treasury.network)];

/**
 * Side-chat threads (agent feature). The wallet is part of every statement's WHERE (the thread
 * is found through its wallet), so a wallet reads and writes only its own threads; no method takes
 * a thread id alone. Statements are single: the Neon HTTP driver has no transactions.
 */
export class ChatRepository {
  constructor(private readonly db: TreasuryDb) {}

  /** One of the wallet's threads for this treasury, or null (not found, or somebody else's). */
  async thread(wallet: string, treasury: Treasury, id: string): Promise<SavedThread | null> {
    const [row] = await this.db.select().from(chatThreads).where(and(eq(chatThreads.id, id), ...belongsTo(wallet, treasury))).limit(1);
    return row ?? null;
  }

  /** The thread the wallet used last for this treasury, or null when it has none yet. */
  async newestThread(wallet: string, treasury: Treasury): Promise<SavedThread | null> {
    const [row] = await this.db
      .select()
      .from(chatThreads)
      .where(and(...belongsTo(wallet, treasury)))
      .orderBy(desc(chatThreads.updatedAt), desc(chatThreads.id))
      .limit(1);
    return row ?? null;
  }

  /** The wallet's threads for this treasury, last used first, each with its first question (one statement, no read per thread). */
  async listThreads(wallet: string, treasury: Treasury, limit = MAX_LISTED_THREADS): Promise<ListedThread[]> {
    // Spelled out with table names: drizzle leaves a column of the only table in a select unqualified, which inside a subquery would read the wrong table.
    const firstQuestion = sql<string | null>`(select m.text from chat_messages m where m.thread_id = chat_threads.id and m.role = 'user' order by m.created_at asc limit 1)`;
    const rows = await this.db
      .select({ id: chatThreads.id, updatedAt: chatThreads.updatedAt, firstQuestion })
      .from(chatThreads)
      .where(and(...belongsTo(wallet, treasury)))
      .orderBy(desc(chatThreads.updatedAt), desc(chatThreads.id))
      .limit(limit);
    return rows;
  }

  /**
   * The thread with this id, created for the wallet when there is none. The client makes the id, so this is one insert
   * that does nothing on a conflict (two first messages at once share the thread), then a read that must find the
   * wallet's own thread for this treasury: an id that is somebody else's, or another treasury's, is refused (null).
   */
  async ensureThread(wallet: string, treasury: Treasury, id: string): Promise<SavedThread | null> {
    await this.db
      .insert(chatThreads)
      .values({ id, wallet, address: treasury.address, network: treasury.network })
      .onConflictDoNothing({ target: chatThreads.id });
    return this.thread(wallet, treasury, id);
  }

  /** The thread's newest messages, oldest first. Empty when the thread is not this wallet's. */
  async messages(wallet: string, threadId: string, limit = MAX_LOADED_MESSAGES): Promise<SavedMessage[]> {
    const rows = await this.db
      .select({ message: chatMessages })
      .from(chatMessages)
      .innerJoin(chatThreads, eq(chatMessages.threadId, chatThreads.id))
      .where(and(eq(chatThreads.id, threadId), eq(chatThreads.wallet, wallet)))
      // Newest first; an answer saved in the same instant as its question is newer ("thresh" sorts before "user").
      .orderBy(desc(chatMessages.createdAt), asc(chatMessages.role))
      .limit(limit);
    return rows.reverse().map(({ message }) => toMessage(message));
  }

  /**
   * Saves the user's message when a turn starts. Null when the thread is not this wallet's. `replacesQuestionId`: a regenerate
   * (or the Retry of one) names the question whose answer it replaces; the database refuses an id that is not a message.
   */
  async addUserMessage(wallet: string, threadId: string, text: string, replacesQuestionId: string | null = null): Promise<SavedMessage | null> {
    if (!(await this.owns(wallet, threadId))) return null;
    const [row] = await this.db.insert(chatMessages).values({ threadId, role: "user", text, replacesQuestionId }).returning();
    await this.touch(wallet, threadId);
    return toMessage(row);
  }

  /**
   * Saves Thresh's message when a turn ends, linked to the user message it answers (replyTo). Null when the
   * thread is not this wallet's, the question is not a user message of that thread, or it already has an answer.
   */
  async addAnswer(wallet: string, threadId: string, replyTo: string, answer: SavedAnswer): Promise<SavedMessage | null> {
    if (!(await this.owns(wallet, threadId))) return null;
    const [question] = await this.db
      .select({ id: chatMessages.id })
      .from(chatMessages)
      .where(and(eq(chatMessages.id, replyTo), eq(chatMessages.threadId, threadId), eq(chatMessages.role, "user")))
      .limit(1);
    if (!question) return null;
    const [row] = await this.db
      .insert(chatMessages)
      .values({
        threadId,
        role: "thresh",
        replyTo,
        text: answer.text,
        steps: answer.steps,
        outcome: answer.outcome,
        votes: answer.votes,
        durationMs: Math.round(answer.durationMs),
        status: answer.status,
      })
      .onConflictDoNothing({ target: chatMessages.replyTo })
      .returning();
    if (!row) return null;
    await this.touch(wallet, threadId);
    return toMessage(row);
  }

  /**
   * Retry, after the new try's question is saved: removes the earlier try of it (its failed answer goes with it,
   * by cascade). The guard is in the statement itself: a question that has a done answer by now is never removed,
   * and only a user message of this wallet's thread can be. Returns whether something was removed. Run it last:
   * a failure before it leaves the earlier try beside the new one, never fewer turns.
   */
  async removeEarlierTry(wallet: string, threadId: string, questionId: string): Promise<boolean> {
    if (!(await this.owns(wallet, threadId))) return false;
    const answer = alias(chatMessages, "answer");
    const removed = await this.db
      .delete(chatMessages)
      .where(
        and(
          eq(chatMessages.id, questionId),
          eq(chatMessages.threadId, threadId),
          eq(chatMessages.role, "user"),
          notExists(this.db.select({ one: sql`1` }).from(answer).where(and(eq(answer.replyTo, chatMessages.id), eq(answer.status, "done")))),
        ),
      )
      .returning({ id: chatMessages.id });
    return removed.length > 0;
  }

  /**
   * Regenerate, after the new answer is saved: removes the question it replaces, with that question's previous answer (by
   * cascade). The guard is in the statement itself: the wallet's own thread, a user message other than the new question,
   * a question whose previous answer is a done one, the one the new question's link names, and only while the new question
   * has a done answer. Returns whether
   * something was removed. A failure leaves both answers on screen after a reload, never none.
   */
  async removeReplaced(wallet: string, threadId: string, oldQuestionId: string, newQuestionId: string): Promise<boolean> {
    if (!(await this.owns(wallet, threadId))) return false;
    const previous = alias(chatMessages, "previous");
    const next = alias(chatMessages, "next");
    const question = alias(chatMessages, "question");
    const removed = await this.db
      .delete(chatMessages)
      .where(
        and(
          eq(chatMessages.id, oldQuestionId),
          ne(chatMessages.id, newQuestionId),
          eq(chatMessages.threadId, threadId),
          eq(chatMessages.role, "user"),
          exists(this.db.select({ one: sql`1` }).from(previous).where(and(eq(previous.replyTo, chatMessages.id), eq(previous.status, "done")))),
          exists(this.db.select({ one: sql`1` }).from(next).where(and(eq(next.replyTo, newQuestionId), eq(next.threadId, threadId), eq(next.status, "done")))),
          // The new question carries the link to this one (so only the question a regenerate named can go).
          exists(this.db.select({ one: sql`1` }).from(question).where(and(eq(question.id, newQuestionId), eq(question.replacesQuestionId, oldQuestionId), eq(question.threadId, threadId)))),
        ),
      )
      .returning({ id: chatMessages.id });
    return removed.length > 0;
  }

  private async owns(wallet: string, threadId: string): Promise<boolean> {
    const [row] = await this.db.select({ id: chatThreads.id }).from(chatThreads).where(and(eq(chatThreads.id, threadId), eq(chatThreads.wallet, wallet))).limit(1);
    return row !== undefined;
  }

  private async touch(wallet: string, threadId: string): Promise<void> {
    await this.db.update(chatThreads).set({ updatedAt: sql`now()` }).where(and(eq(chatThreads.id, threadId), eq(chatThreads.wallet, wallet)));
  }
}

function toMessage(row: typeof chatMessages.$inferSelect): SavedMessage {
  return {
    id: row.id,
    role: row.role,
    replyTo: row.replyTo,
    replacesQuestionId: row.replacesQuestionId,
    text: row.text,
    steps: row.steps as OnboardStep[],
    outcome: row.outcome as OnboardOutcome | null,
    votes: row.votes as ChatVoteCard[],
    durationMs: row.durationMs,
    status: row.status,
    createdAt: row.createdAt,
  };
}
