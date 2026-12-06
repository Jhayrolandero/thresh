import { STEP_LABELS } from "@/features/agent/domain/step-text";
import type { OnboardStep } from "@/features/agent/domain/onboarding";

import type { ClearedOutcome, ProgressState, ProgressStore, ProgressTarget } from "../domain/answer-progress-state";
import { PLACEHOLDER_DONE_LINE, PLACEHOLDER_LINE } from "../domain/copy";

export type { ProgressState, ProgressStore, ProgressTarget } from "../domain/answer-progress-state";

/** What the progress message needs from Telegram. */
export type ProgressApi = {
  /** A plain-text reply to the member's message; the sent message's id. */
  sendPlaceholder(chatId: number, text: string, replyToMessageId: number): Promise<number>;
  editMessage(chatId: number, messageId: number, text: string): Promise<void>;
  deleteMessage(chatId: number, messageId: number): Promise<void>;
  sendTyping(chatId: number): Promise<void>;
};

const keyOf = (target: ProgressTarget) => `${target.chatId}:${target.messageId}`;

/** The store in this process's memory: tests and scripts. The bot uses the Neon one (data/progress-repository). */
export const memoryProgressStore = (): ProgressStore => {
  const states = new Map<string, ProgressState>();
  return {
    async get(target) {
      const state = states.get(keyOf(target));
      return state ? { ...state } : undefined;
    },
    async claim(target, state) {
      if (states.has(keyOf(target))) return false;
      states.set(keyOf(target), { ...state });
      return true;
    },
    async update(target, patch) {
      const state = states.get(keyOf(target));
      if (state) states.set(keyOf(target), { ...state, ...patch });
    },
  };
};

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
 * safe to run again, also in another process (a workflow step that is retried, or the next step): start never
 * posts a second placeholder (an atomic claim), clear and deliver act once (their outcome is stored). None of
 * them throws for a Telegram failure, and none runs the agent: the caller does that between start and deliver.
 * The state is read from the store once per instance and kept here too, so show() (called on every tool step)
 * does not read the database each time.
 */
export function createAnswerProgress(deps: AnswerProgressDeps) {
  const store = deps.store ?? memoryProgressStore();
  const every = deps.every ?? intervalEvery;
  const local = new Map<string, ProgressState>();

  async function load(target: ProgressTarget): Promise<ProgressState | undefined> {
    const cached = local.get(keyOf(target));
    if (cached) return cached;
    const stored = await store.get(target);
    // Another call may have loaded (and moved on) meanwhile: keep its newer state.
    if (stored && !local.has(keyOf(target))) local.set(keyOf(target), stored);
    return local.get(keyOf(target));
  }

  async function save(target: ProgressTarget, patch: Partial<ProgressState>): Promise<void> {
    const state = local.get(keyOf(target));
    if (state) local.set(keyOf(target), { ...state, ...patch });
    await store.update(target, patch);
  }

  /** Step 1: post the placeholder as a reply to the question (once). */
  async function start(target: ProgressTarget): Promise<void> {
    if (await load(target)) return;
    // Claimed before the send, so a concurrent or repeated start sees it and posts nothing.
    const state: ProgressState = { placeholderId: null, lastText: PLACEHOLDER_LINE, lastEditAt: deps.now() };
    if (!(await store.claim(target, state))) return;
    local.set(keyOf(target), state);
    let placeholderId: number;
    try {
      placeholderId = await deps.api.sendPlaceholder(target.chatId, PLACEHOLDER_LINE, target.messageId);
    } catch {
      // No placeholder: the answer is sent as usual.
      return;
    }
    await save(target, { placeholderId });
  }

  async function edit(target: ProgressTarget, text: string): Promise<void> {
    await load(target);
    // Read again after the await: a show that ran meanwhile may have taken this edit slot.
    const state = local.get(keyOf(target));
    if (!state || state.placeholderId === null || state.cleared || state.lastText === text) return;
    const now = deps.now();
    if (now - state.lastEditAt < PROGRESS_EDIT_EVERY_MS) return;
    // Taken here before any await, so a second show in the same tick sees it.
    local.set(keyOf(target), { ...state, lastText: text, lastEditAt: now });
    await deps.api.editMessage(target.chatId, state.placeholderId, text).catch(() => {});
    await store.update(target, { lastText: text, lastEditAt: now });
  }

  /** Step 2: show what the agent is doing now; skipped when unchanged, too soon after the last edit, or already cleared. */
  function show(target: ProgressTarget, text: string): void {
    void edit(target, text).catch(() => {});
  }

  /**
   * Step 3: take the placeholder away. "deleted": it is gone. "edited": it could not be deleted (rights, too old)
   * and now says fallbackText. "stuck": neither worked. "none": there was none. The same answer on every run.
   */
  async function clear(target: ProgressTarget, fallbackText: string): Promise<ClearedOutcome | "none"> {
    const state = await load(target);
    if (!state || state.placeholderId === null) return "none";
    if (state.cleared) return state.cleared;
    const id = state.placeholderId;
    let cleared: ClearedOutcome;
    try {
      await deps.api.deleteMessage(target.chatId, id);
      cleared = "deleted";
    } catch {
      cleared = await deps.api.editMessage(target.chatId, id, fallbackText).then(
        () => "edited" as const,
        () => "stuck" as const,
      );
    }
    await save(target, { cleared });
    return cleared;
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
    const state = await load(target);
    if (state?.delivered) return;
    const outcome = await clear(target, text);
    // Marked after the send: if it throws, the caller's error line can still go out.
    if (outcome !== "edited") await send();
    // Marked even when there was no placeholder (it could not be sent), so no later closing line follows the answer.
    await markDelivered(target);
  }

  /**
   * Something of the answer reached the chat (a proposal, the treasury buttons, a refusal): from now on the
   * error line must not follow it, whatever fails after (fail() checks delivered).
   */
  async function markDelivered(target: ProgressTarget): Promise<void> {
    const state = await load(target);
    if (state?.delivered) return;
    if (state) return save(target, { delivered: true });
    const fresh: ProgressState = { placeholderId: null, lastText: "", lastEditAt: deps.now(), delivered: true };
    if (await store.claim(target, fresh)) local.set(keyOf(target), fresh);
    else await store.update(target, { delivered: true });
  }

  /** Keeps "typing" showing in the chat until the returned function is called. */
  function typing(chatId: number): () => void {
    const ping = () => void deps.api.sendTyping(chatId).catch(() => {});
    ping();
    return every(ping, TYPING_EVERY_MS);
  }

  return { start, show, clear, dismiss, deliver, markDelivered, typing };
}

export type AnswerProgress = ReturnType<typeof createAnswerProgress>;
