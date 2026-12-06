/** How the placeholder went away: deleted, edited into the answer (it could not be deleted), or neither worked. */
export const CLEARED_OUTCOMES = ["deleted", "edited", "stuck"] as const;
export type ClearedOutcome = (typeof CLEARED_OUTCOMES)[number];

/** The progress message of one question, as the steps that answer it share it. */
export type ProgressState = {
  /** Null: the placeholder could not be sent, so there is nothing to update or remove. */
  placeholderId: number | null;
  lastText: string;
  lastEditAt: number;
  /** Set once the placeholder is gone (deleted or edited into the answer): later steps do nothing. */
  cleared?: ClearedOutcome;
  /** Set once the final answer reached the chat. */
  delivered?: boolean;
};

/** The one message a question is about: Telegram ids are unique per chat, so these two name a question for good. */
export type ProgressTarget = { chatId: number; messageId: number };

/**
 * Where each question's progress state lives: memory for tests, Neon for the bot (every step and instance
 * sees the same state). claim is atomic: only the first caller for a target gets true.
 */
export type ProgressStore = {
  get(target: ProgressTarget): Promise<ProgressState | undefined>;
  /** Stores the state unless one exists; whether this call stored it. */
  claim(target: ProgressTarget, state: ProgressState): Promise<boolean>;
  update(target: ProgressTarget, patch: Partial<ProgressState>): Promise<void>;
};
