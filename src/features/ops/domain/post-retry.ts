import { NEW_WINDOW_MS, type TelegramStatus } from "@/features/watch/domain/alert";

export type RetryCandidate = { status: TelegramStatus; createdAtMs: number; linked: boolean };

/**
 * A failed post can be tried again only when all three hold: it gave up after its last try
 * (failed_3), its treasury still has a Telegram group, and it is newer than the window the watch loop
 * posts within (older alerts are never picked up, so a retry would park them as pending for good).
 */
export function canRetryPost(candidate: RetryCandidate, nowMs: number): boolean {
  return candidate.status === "failed_3" && candidate.linked && nowMs - candidate.createdAtMs < NEW_WINDOW_MS;
}

/** Why a failed post has no Retry button, for the muted note; null when it can be retried or has no note. */
export function retryNote(candidate: RetryCandidate, nowMs: number): string | null {
  if (candidate.status !== "failed_3" || canRetryPost(candidate, nowMs)) return null;
  if (!candidate.linked) return "No group linked";
  return "Older than a day";
}

/** The tries a failed status stands for ("failed_2" is 2 of 3). */
export function triesOf(status: TelegramStatus): number | null {
  const match = /^failed_(\d)$/.exec(status);
  return match ? Number(match[1]) : null;
}
