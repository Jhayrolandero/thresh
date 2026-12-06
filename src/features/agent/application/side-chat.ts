import type { Owner } from "@/features/auth/domain/owner";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { ChatRepository, SavedAnswer } from "../data/chat-repository";
import type { ChatTurn } from "../domain/chat-history";
import { historyOf, readTurns, retriedTurn, threadTitle, type SavedTurn, type ThreadSummary } from "../domain/side-chat";

export type SideChatTreasury = { address: string; network: SolanaNetwork };

/**
 * What the panel opens with: whether the visitor is logged in with a wallet, their threads for this treasury (last used first),
 * and the turns of the open one (the thread asked for, else the last used; none yet: null and no turns).
 */
export type SideChatView = { loggedIn: boolean; threadId: string | null; threads: ThreadSummary[]; turns: SavedTurn[] };

/** The thread id sent with a turn is somebody else's (or another treasury's): the turn is refused, nothing is saved. */
export class ThreadRefusedError extends Error {
  constructor() {
    super("That chat thread is not this visitor's.");
    this.name = "ThreadRefusedError";
  }
}

/** The answer to regenerate is not the newest turn, is not a done answer, or is not the question sent: nothing is saved and nothing runs. */
export class RegenerateRefusedError extends Error {
  constructor() {
    super("That answer cannot be regenerated.");
    this.name = "RegenerateRefusedError";
  }
}

/**
 * A started turn. `saved`: the question is saved, so its answer can be (threadId and questionId say where).
 * `history` is what the model gets. `error`: why a logged-in turn could not be saved, for the caller to log
 * (the turn still runs, with whatever history could be read). `retryError`: the turn is saved, but the earlier
 * try it replaces could not be removed (it shows beside the new one: a duplicate, nothing lost).
 * `replaces`: a regenerate, the question whose answer this turn redoes; it is removed only once the new answer is saved (see finish).
 */
export type StartedTurn = { saved: boolean; threadId: string | null; questionId: string | null; history: ChatTurn[]; error?: unknown; retryError?: unknown; replaces?: string };

const UNSAVED: Omit<StartedTurn, "history"> = { saved: false, threadId: null, questionId: null };

/**
 * Saving and loading the side chat (agent feature). The owner comes from the session (a wallet) or the guest
 * cookie, never from the page (null when there is neither, or no secret to sign a guest cookie with): a chat with no owner works but
 * saves nothing, and its history is the browser's own. A saved turn's history comes from the saved thread only, never from what the browser sends: if the
 * thread cannot be read it is empty, not the browser's.
 */
export function createSideChat(repository: ChatRepository) {
  /**
   * The owner's threads for this treasury and the turns of the open one. `threadId` asks for one (an id that is not
   * the owner's opens nothing); without it the last used opens. Throws when the database fails.
   */
  async function load(owner: Owner | null, treasury: SideChatTreasury, threadId?: string): Promise<SideChatView> {
    if (!owner) return { loggedIn: false, threadId: null, threads: [], turns: [] };
    const loggedIn = owner.kind === "wallet";
    const listed = await repository.listThreads(owner, treasury);
    const threads = listed.map((t): ThreadSummary => ({ id: t.id, title: threadTitle(t.firstQuestion), updatedAt: t.updatedAt.getTime() }));
    const open = threadId ? await repository.thread(owner, treasury, threadId) : listed[0];
    if (!open) return { loggedIn, threadId: null, threads, turns: [] };
    return { loggedIn, threadId: open.id, threads, turns: readTurns(await repository.messages(owner, open.id)) };
  }

  /**
   * The "+" button: a new empty chat, created on the server now so it shows in the history as "New chat" until its first
   * message gives it a title. An empty chat the owner already has for this treasury is reused (pressing + again piles
   * nothing up). Returns the id to open, or null when the id sent is somebody else's. Throws when the database fails.
   */
  async function openNew(owner: Owner, treasury: SideChatTreasury, threadId: string): Promise<string | null> {
    const empty = (await repository.listThreads(owner, treasury)).find((thread) => thread.firstQuestion === null);
    if (empty) return empty.id;
    return (await repository.ensureThread(owner, treasury, threadId))?.id ?? null;
  }

  /**
   * Starts a turn: finds or creates the thread (the client's id), reads the history from it, then saves the user's message.
   * `retry` asks the same question again: the earlier unanswered or failed try is kept out of the history and,
   * once the new question is saved, removed. Nothing is deleted first, so a database failure at any point
   * leaves at worst the earlier try beside the new one, never fewer turns. Logged out: nothing is saved, the
   * browser's history is used. Never throws: a logged-in failure comes back as `saved: false` with `error` (a ThreadRefusedError when the id is not the wallet's).
   */
  async function start(input: { owner: Owner | null; treasury: SideChatTreasury; threadId: string; text: string; retry?: boolean; regenerate?: string; browserHistory: ChatTurn[] }): Promise<StartedTurn> {
    const { owner, treasury, text } = input;
    if (!owner) return { ...UNSAVED, history: input.browserHistory };
    let history: ChatTurn[] = [];
    try {
      const thread = await repository.ensureThread(owner, treasury, input.threadId);
      if (!thread) return { ...UNSAVED, history, error: new ThreadRefusedError() };
      const turns = readTurns(await repository.messages(owner, thread.id));
      // Regenerate: the newest turn, answered well, asked again. Its question and answer stay out of the history and stay saved
      // until the new answer is saved; then they are removed (finish), so a reload shows what the screen shows.
      const regenerated = input.regenerate ? turns.find((turn) => turn.id === input.regenerate) : undefined;
      if (input.regenerate && (!regenerated || regenerated !== turns.at(-1) || regenerated.state !== "done" || regenerated.text !== text)) {
        return { ...UNSAVED, history, error: new RegenerateRefusedError() };
      }
      const earlier = regenerated ?? (input.retry ? retriedTurn(turns, text) : null);
      history = historyOf(turns.filter((turn) => turn !== earlier));
      // The link to the answer this turn replaces is saved with its question, so a Retry of a failed regenerate carries it on
      // (the replaced exchange stays out of the history and of reads while the link exists).
      const replaces = regenerated?.id ?? earlier?.replaces ?? null;
      const question = await repository.addUserMessage(owner, thread.id, text, replaces);
      if (!question) throw new Error("The question was not saved.");
      const started: StartedTurn = { saved: true, threadId: thread.id, questionId: question.id, history, ...(replaces ? { replaces } : {}) };
      if (!earlier || regenerated) return started;
      try {
        await repository.removeEarlierTry(owner, thread.id, earlier.id);
      } catch (retryError) {
        return { ...started, retryError };
      }
      return started;
    } catch (error) {
      return { ...UNSAVED, history, error };
    }
  }

  /**
   * Saves Thresh's answer (or the failure) of a started turn, linked to its question. True when saved; true
   * too for a turn that was never meant to be (logged out). Throws when the database fails, and returns false
   * when the question was not saved or the answer was refused. A regenerate removes the answer it replaces once the new one
   * is saved well (a failed new answer keeps the old one); if that removal fails, both stay and `onReplaceError` hears of it.
   */
  async function finish(owner: Owner | null, started: StartedTurn, answer: SavedAnswer, onReplaceError?: (error: unknown) => void): Promise<boolean> {
    if (!owner) return true;
    if (!started.saved || !started.threadId || !started.questionId) return false;
    const kept = (await repository.addAnswer(owner, started.threadId, started.questionId, answer)) !== null;
    if (kept && started.replaces && answer.status === "done") {
      try {
        await repository.removeReplaced(owner, started.threadId, started.replaces, started.questionId);
      } catch (error) {
        onReplaceError?.(error);
      }
    }
    return kept;
  }

  return { load, openNew, start, finish };
}

export type SideChat = ReturnType<typeof createSideChat>;
