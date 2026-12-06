import { and, asc, desc, eq, exists, isNull, ne, notExists, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import type { OnboardOutcome, OnboardStep } from "@/features/agent/domain/onboarding";
import type { Owner } from "@/features/auth/domain/owner";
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

/** The WHERE of an owner's threads: a wallet's, or a guest's that no wallet has taken over (login). */
const ownedBy = (owner: Owner) => (owner.kind === "wallet" ? eq(chatThreads.wallet, owner.id) : and(eq(chatThreads.guestId, owner.id), isNull(chatThreads.wallet)));

/**
 * The WHERE of the threads an owner's turn may still finish into: also a guest's thread a wallet has taken over since the turn began
 * (the guest logged in while the answer streamed). Only the end of a turn that already started uses it, never a read or a new message.
 */
const startedBy = (owner: Owner) => (owner.kind === "wallet" ? eq(chatThreads.wallet, owner.id) : eq(chatThreads.guestId, owner.id));

/** The WHERE of an owner's threads about a treasury. */
const belongsTo = (owner: Owner, treasury: Treasury) => [ownedBy(owner), eq(chatThreads.address, treasury.address), eq(chatThreads.network, treasury.network)];

/**
 * Side-chat threads (agent feature). The owner (a wallet, or a guest) is part of every statement's WHERE (the thread
 * is found through its owner), so an owner reads and writes only its own threads; no method takes
 * a thread id alone. Statements are single: the Neon HTTP driver has no transactions.
 */
export class ChatRepository {
  constructor(private readonly db: TreasuryDb) {}

  /** One of the owner's threads for this treasury, or null (not found, or somebody else's). */
  async thread(owner: Owner, treasury: Treasury, id: string): Promise<SavedThread | null> {
    const [row] = await this.db.select().from(chatThreads).where(and(eq(chatThreads.id, id), ...belongsTo(owner, treasury))).limit(1);
    return row ? toThread(row) : null;
  }

  /** The thread the owner used last for this treasury, or null when it has none yet. */
  async newestThread(owner: Owner, treasury: Treasury): Promise<SavedThread | null> {
    const [row] = await this.db
      .select()
      .from(chatThreads)
      .where(and(...belongsTo(owner, treasury)))
      .orderBy(desc(chatThreads.updatedAt), desc(chatThreads.id))
      .limit(1);
    return row ? toThread(row) : null;
  }

  /** The owner's threads for this treasury, last used first, each with its first question (one statement, no read per thread). */
  async listThreads(owner: Owner, treasury: Treasury, limit = MAX_LISTED_THREADS): Promise<ListedThread[]> {
    // Spelled out with table names: drizzle leaves a column of the only table in a select unqualified, which inside a subquery would read the wrong table.
    const firstQuestion = sql<string | null>`(select m.text from chat_messages m where m.thread_id = chat_threads.id and m.role = 'user' order by m.created_at asc limit 1)`;
    const rows = await this.db
      .select({ id: chatThreads.id, updatedAt: chatThreads.updatedAt, firstQuestion })
      .from(chatThreads)
      .where(and(...belongsTo(owner, treasury)))
      .orderBy(desc(chatThreads.updatedAt), desc(chatThreads.id))
      .limit(limit);
    return rows;
  }

  /**
   * The thread with this id, created for the owner when there is none. The client makes the id, so this is one insert
   * that does nothing on a conflict (two first messages at once share the thread), then a read that must find the
   * owner's own thread for this treasury: an id that is somebody else's, or another treasury's, is refused (null).
   */
  async ensureThread(owner: Owner, treasury: Treasury, id: string): Promise<SavedThread | null> {
    await this.db
      .insert(chatThreads)
      .values({ id, ...(owner.kind === "wallet" ? { wallet: owner.id } : { guestId: owner.id }), address: treasury.address, network: treasury.network })
      .onConflictDoNothing({ target: chatThreads.id });
    return this.thread(owner, treasury, id);
  }

  /** The thread's newest messages, oldest first. Empty when the thread is not this owner's. */
  async messages(owner: Owner, threadId: string, limit = MAX_LOADED_MESSAGES): Promise<SavedMessage[]> {
    const rows = await this.db
      .select({ message: chatMessages })
      .from(chatMessages)
      .innerJoin(chatThreads, eq(chatMessages.threadId, chatThreads.id))
      .where(and(eq(chatThreads.id, threadId), ownedBy(owner)))
      // Newest first; an answer saved in the same instant as its question is newer ("thresh" sorts before "user").
      .orderBy(desc(chatMessages.createdAt), asc(chatMessages.role))
      .limit(limit);
    return rows.reverse().map(({ message }) => toMessage(message));
  }

  /**
   * Saves the user's message when a turn starts. Null when the thread is not this owner's. `replacesQuestionId`: a regenerate
   * (or the Retry of one) names the question whose answer it replaces; the database refuses an id that is not a message.
   */
  async addUserMessage(owner: Owner, threadId: string, text: string, replacesQuestionId: string | null = null): Promise<SavedMessage | null> {
    if (!(await this.owns(owner, threadId))) return null;
    const [row] = await this.db.insert(chatMessages).values({ threadId, role: "user", text, replacesQuestionId }).returning();
    await this.touch(owner, threadId);
    return toMessage(row);
  }

  /**
   * Saves Thresh's message when a turn ends, linked to the user message it answers (replyTo). Null when the
   * thread is not this owner's, the question is not a user message of that thread, or it already has an answer.
   */
  async addAnswer(owner: Owner, threadId: string, replyTo: string, answer: SavedAnswer): Promise<SavedMessage | null> {
    if (!(await this.owns(owner, threadId, startedBy))) return null;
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
    await this.touch(owner, threadId);
    return toMessage(row);
  }

  /**
   * Retry, after the new try's question is saved: removes the earlier try of it (its failed answer goes with it,
   * by cascade). The guard is in the statement itself: a question that has a done answer by now is never removed,
   * and only a user message of this owner's thread can be. Returns whether something was removed. Run it last:
   * a failure before it leaves the earlier try beside the new one, never fewer turns.
   */
  async removeEarlierTry(owner: Owner, threadId: string, questionId: string): Promise<boolean> {
    if (!(await this.owns(owner, threadId))) return false;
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
   * cascade). The guard is in the statement itself: the owner's own thread, a user message other than the new question,
   * a question whose previous answer is a done one, the one the new question's link names, and only while the new question
   * has a done answer. Returns whether
   * something was removed. A failure leaves both answers on screen after a reload, never none.
   */
  async removeReplaced(owner: Owner, threadId: string, oldQuestionId: string, newQuestionId: string): Promise<boolean> {
    if (!(await this.owns(owner, threadId, startedBy))) return false;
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

  /**
   * Login: the guest's threads become the wallet's. One statement. A thread is never a duplicate (a wallet has many per
   * treasury), so every one moves; the guest then has none left. The guest id stays on the row so a turn of theirs that is
   * still being answered can finish into it (addAnswer), and a repeat of this statement finds nothing left to move.
   */
  async adoptGuest(guestId: string, wallet: string): Promise<void> {
    await this.db.update(chatThreads).set({ wallet }).where(and(eq(chatThreads.guestId, guestId), isNull(chatThreads.wallet)));
  }

  private async owns(owner: Owner, threadId: string, scope: (owner: Owner) => SQL | undefined = ownedBy): Promise<boolean> {
    const [row] = await this.db.select({ id: chatThreads.id }).from(chatThreads).where(and(eq(chatThreads.id, threadId), scope(owner))).limit(1);
    return row !== undefined;
  }

  private async touch(owner: Owner, threadId: string): Promise<void> {
    await this.db.update(chatThreads).set({ updatedAt: sql`now()` }).where(and(eq(chatThreads.id, threadId), startedBy(owner)));
  }
}

function toThread(row: typeof chatThreads.$inferSelect): SavedThread {
  return { id: row.id, wallet: row.wallet, address: row.address, network: row.network, createdAt: row.createdAt, updatedAt: row.updatedAt };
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
