export type TtlCache<T> = {
  /** The entry for key, or the result of load() stored under it for ttlMs. */
  get(key: string, load: () => T): T;
  /** The live entry for key, if there is one; never loads. */
  peek(key: string): T | undefined;
};

/**
 * A small in-memory cache with a time-to-live per entry, for values that are
 * promises (so concurrent callers share one load). The clock is injected. At
 * most maxEntries are kept: the oldest go first. Per server instance only.
 */
export function createTtlCache<T>({
  ttlMs,
  now,
  maxEntries = 50,
}: {
  ttlMs: number;
  now: () => number;
  maxEntries?: number;
}): TtlCache<T> {
  const entries = new Map<string, { value: T; expiresAt: number }>();

  return {
    peek(key) {
      const hit = entries.get(key);
      return hit && hit.expiresAt > now() ? hit.value : undefined;
    },

    get(key, load) {
      const at = now();
      const hit = entries.get(key);
      if (hit && hit.expiresAt > at) return hit.value;

      const value = load();
      entries.delete(key);
      entries.set(key, { value, expiresAt: at + ttlMs });
      while (entries.size > maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest === undefined) break;
        entries.delete(oldest);
      }
      return value;
    },
  };
}
