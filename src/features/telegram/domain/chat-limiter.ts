export const MAX_QUESTIONS_PER_HOUR = 20;
const HOUR_MS = 60 * 60 * 1000;

export type Admission = "ok" | "busy" | "hourly";

/**
 * Per-chat rate limit: one question at a time, and at most 20 an hour (brief).
 * In memory, with the clock injected. A process restart forgets it; that is
 * fine for a guard against a runaway group, not a quota.
 */
export function createChatLimiter({ now, perHour = MAX_QUESTIONS_PER_HOUR }: { now: () => number; perHour?: number }) {
  const busy = new Set<number>();
  const started = new Map<number, number[]>();

  return {
    /** "ok" starts the question: call finish when it ends. */
    admit(chatId: number): Admission {
      if (busy.has(chatId)) return "busy";
      const since = now() - HOUR_MS;
      const recent = (started.get(chatId) ?? []).filter((at) => at > since);
      if (recent.length >= perHour) {
        started.set(chatId, recent);
        return "hourly";
      }
      started.set(chatId, [...recent, now()]);
      busy.add(chatId);
      return "ok";
    },
    finish(chatId: number): void {
      busy.delete(chatId);
    },
  };
}

export type ChatLimiter = ReturnType<typeof createChatLimiter>;
