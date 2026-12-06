import { z } from "zod";

/**
 * One member question handed from the webhook (or the polling bot) to whatever answers it: plain JSON only,
 * so it can be a workflow run's input (Workflow serializes run arguments; no clients or class instances).
 * Built by the message handler once the question is admitted; the answer recomputes everything else
 * (the group's treasuries, the chat's memory) when it runs.
 */
export type AnswerJob = {
  /** The question's key (see questionKey): admission, dedup and the run's hook token all use it. */
  key: string;
  chatId: number;
  /** The member's message: the placeholder and the answer reply to it. */
  messageId: number;
  /** The question without the @mention, already cut to the chat-text limit. */
  text: string;
  /** Who asked (their admin rights decide whether a change may be proposed); absent for an anonymous admin or a channel. */
  from?: { id: number; username?: string; name: string };
  /** The bot message the member replied to, only when it was the bot's. */
  repliedTo?: { messageId?: number; text?: string };
  /** The treasury a "Which treasury?" button picked; absent: every treasury the group follows. */
  only?: string;
};

export const answerJobSchema = z.object({
  key: z.string().min(1).max(200),
  chatId: z.number().int(),
  messageId: z.number().int(),
  text: z.string().min(1),
  from: z.object({ id: z.number().int(), username: z.string().optional(), name: z.string() }).optional(),
  repliedTo: z.object({ messageId: z.number().int().optional(), text: z.string().optional() }).optional(),
  only: z.string().optional(),
});

/**
 * "<chat id>:<update id>": Telegram's update_id names one delivery of one update for good, so the same
 * update sent twice gets the same key (TG-API Update: update_id "allows you to ignore repeated updates").
 * Without an update id (an older caller), the message id plus the time: unique, but no dedup.
 */
export function questionKey(chatId: number, updateId: number | undefined, fallback: { messageId: number; now: number }): string {
  return updateId === undefined ? `${chatId}:m${fallback.messageId}:${fallback.now}` : `${chatId}:${updateId}`;
}

/** The workflow hook token of a question (user, 2026-12-05: "tg:update:<chat id>:<update_id>"). Holds ids only, never chat text: tokens are stored unencrypted. */
export const answerHookToken = (key: string): string => `tg:update:${key}`;
