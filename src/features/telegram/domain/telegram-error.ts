/**
 * What a failed Telegram call means for a retry, read from the error's shape only (grammY's GrammyError
 * carries error_code and parameters.retry_after; a network failure has neither).
 *
 * - "wait": 429 Too Many Requests; retry after retryAfterMs (TG-API ResponseParameters.retry_after, seconds).
 * - "give up": any other 4xx (message not found, can't be edited, bot kicked, bad request): the same call
 *   will fail again, so retrying only spams the chat.
 * - "retry": 5xx, a network failure, or anything that is not a Telegram error: may work next time.
 */
export type TelegramFailure = { kind: "wait"; retryAfterMs: number } | { kind: "give up" } | { kind: "retry" };

/** Retry after this when Telegram says 429 without retry_after (our choice). */
export const DEFAULT_RETRY_AFTER_MS = 3_000;

export function classifyTelegramError(error: unknown): TelegramFailure {
  const e = error as { error_code?: unknown; parameters?: { retry_after?: unknown } } | null;
  const code = typeof e?.error_code === "number" ? e.error_code : null;
  if (code === null) return { kind: "retry" };
  if (code === 429) {
    const seconds = typeof e?.parameters?.retry_after === "number" ? e.parameters.retry_after : null;
    return { kind: "wait", retryAfterMs: seconds !== null && seconds > 0 ? seconds * 1000 : DEFAULT_RETRY_AFTER_MS };
  }
  if (code >= 400 && code < 500) return { kind: "give up" };
  return { kind: "retry" };
}
