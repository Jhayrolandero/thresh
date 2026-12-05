import { STEP_LABELS } from "@/features/agent/domain/step-text";
import type { OnboardStep } from "@/features/agent/domain/onboarding";

import { PLACEHOLDER_DONE_LINE, PLACEHOLDER_LINE } from "../domain/copy";

/** The one message a question is about: Telegram ids are unique per chat, so these two name a question for good. */
export type ProgressTarget = { chatId: number; messageId: number };

/** What the progress message needs from Telegram. */
export type ProgressApi = {
  /** A plain-text reply to the member's message; the sent message's id. */
  sendPlaceholder(chatId: number, text: string, replyToMessageId: number): Promise<number>;
  editMessage(chatId: number, messageId: number, text: string): Promise<void>;
  deleteMessage(chatId: number, messageId: number): Promise<void>;
  sendTyping(chatId: number): Promise<void>;
};

type ProgressState = {
  /** Null: the placeholder could not be sent, so there is nothing to update or remove. */
  placeholderId: number | null;
  lastText: string;
  lastEditAt: number;
  /** Set once the placeholder is gone (deleted or edited into the answer): later steps do nothing. */
  cleared?: "deleted" | "edited" | "stuck";
  /** Set once the final answer reached the chat. */
  delivered?: boolean;
};

/**
 * Where each question's progress state lives. In memory for the long-polling bot; a durable workflow can pass a
 * store of its own, so a step that runs again finds what the first run did.
 */
export type ProgressStore = { get(key: string): ProgressState | undefined; set(key: string, state: ProgressState): void };

export const memoryProgressStore = (): ProgressStore => {
  const states = new Map<string, ProgressState>();
  return { get: (key) => states.get(key), set: (key, state) => void states.set(key, state) };
};

const keyOf = (target: ProgressTarget) => `${target.chatId}:${target.messageId}`;

/** At most one edit this often: Telegram limits how fast one chat's messages may be edited. */
export const PROGRESS_EDIT_EVERY_MS = 1_500;
/** Telegram's "typing" fades after about 5 s. */
export const TYPING_EVERY_MS = 4_000;

/** The placeholder's text for a step, from the same labels the web chat shows. */
export const stepProgressText = (step: Pick<OnboardStep, "tool">): string => `${STEP_LABELS[step.tool]}…`;

export type AnswerProgressDeps = {
  api: ProgressApi;
  now: () => number;
  store?: ProgressStore;
  /** Runs fn every ms until the returned function is called; defaults to setInterval. */
  every?: (fn: () => void, ms: number) => () => void;
};

const intervalEvery = (fn: () => void, ms: number) => {
  const timer = setInterval(fn, ms);
  return () => clearInterval(timer);
};

/**
 * The "Thresh is on it…" message of one question, in separate steps. Each is keyed by chat id + message id and
 * safe to run again: start never posts a second placeholder, clear and deliver act once. None of them throws for a
 * Telegram failure, and none runs the agent: the caller does that between start and deliver.
 */
export function createAnswerProgress(deps: AnswerProgressDeps) {
  const store = deps.store ?? memoryProgressStore();
  const every = deps.every ?? intervalEvery;

  /** Step 1: post the placeholder as a reply to the question (once). */
  async function start(target: ProgressTarget): Promise<void> {
    const key = keyOf(target);
    if (store.get(key)) return;
    // Claimed before the send, so a concurrent second start sees it and posts nothing.
    const state: ProgressState = { placeholderId: null, lastText: PLACEHOLDER_LINE, lastEditAt: deps.now() };
    store.set(key, state);
    try {
      state.placeholderId = await deps.api.sendPlaceholder(target.chatId, PLACEHOLDER_LINE, target.messageId);
    } catch {
      // No placeholder: the answer is sent as usual.
    }
  }

  /** Step 2: show what the agent is doing now; skipped when unchanged, too soon after the last edit, or already cleared. */
  function show(target: ProgressTarget, text: string): void {
    const state = store.get(keyOf(target));
    if (!state || state.placeholderId === null || state.cleared || state.lastText === text) return;
    const now = deps.now();
    if (now - state.lastEditAt < PROGRESS_EDIT_EVERY_MS) return;
    state.lastText = text;
    state.lastEditAt = now;
    void deps.api.editMessage(target.chatId, state.placeholderId, text).catch(() => {});
  }

  /**
   * Step 3: take the placeholder away. "deleted": it is gone. "edited": it could not be deleted (rights, too old)
   * and now says fallbackText. "stuck": neither worked. "none": there was none. The same answer on every run.
   */
  async function clear(target: ProgressTarget, fallbackText: string): Promise<"deleted" | "edited" | "stuck" | "none"> {
    const state = store.get(keyOf(target));
    if (!state || state.placeholderId === null) return "none";
    if (state.cleared) return state.cleared;
    const id = state.placeholderId;
    try {
      await deps.api.deleteMessage(target.chatId, id);
      state.cleared = "deleted";
    } catch {
      state.cleared = await deps.api.editMessage(target.chatId, id, fallbackText).then(
        () => "edited" as const,
        () => "stuck" as const,
      );
    }
    return state.cleared;
  }

  /** For an answer that is not one plain text (buttons follow): the placeholder goes, or says it is done. */
  async function dismiss(target: ProgressTarget): Promise<void> {
    await clear(target, PLACEHOLDER_DONE_LINE);
  }

  /**
   * Step 4: the final answer. The placeholder is deleted and send() posts the answer as a new reply (so members are
   * notified); if the delete fails the placeholder is edited into the answer and nothing is sent. Once per question.
   */
  async function deliver(target: ProgressTarget, text: string, send: () => Promise<void>): Promise<void> {
    const state = store.get(keyOf(target));
    if (state?.delivered) return;
    const outcome = await clear(target, text);
    // Marked after the send: if it throws, the caller's error line can still go out.
    if (outcome !== "edited") await send();
    if (state) state.delivered = true;
  }

  /** Keeps "typing" showing in the chat until the returned function is called. */
  function typing(chatId: number): () => void {
    const ping = () => void deps.api.sendTyping(chatId).catch(() => {});
    ping();
    return every(ping, TYPING_EVERY_MS);
  }

  return { start, show, clear, dismiss, deliver, typing };
}

export type AnswerProgress = ReturnType<typeof createAnswerProgress>;
