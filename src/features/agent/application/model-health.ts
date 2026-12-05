import { describeModelError, isAbort } from "../domain/model-error";
import type { ModelRef, ModelRole } from "../domain/model-role";
import type { ModelSettingsCache } from "./model-settings-cache";

/** The same failure is not written again within this window (a burst of 429s is one write). */
export const SAME_ERROR_WINDOW_MS = 60_000;

export type HealthStore = {
  recordError(role: ModelRole, message: string, at: Date): Promise<void>;
  clearError(role: ModelRole): Promise<void>;
};

export type ModelHealth = {
  failure(role: ModelRole, ref: ModelRef, error: unknown, signal?: AbortSignal): void;
  success(role: ModelRole): void;
};

export type ModelHealthDeps = { store: HealthStore; cache: ModelSettingsCache; now(): number };

/**
 * Keeps each role's last error current. Best effort and never awaited by the answer path: a write that fails is
 * dropped. A success writes only when the row shows an error (the cached row says so), a failure only when it
 * is a new message or an old one.
 */
export function createModelHealth({ store, cache, now }: ModelHealthDeps): ModelHealth {
  const background = (work: Promise<void>) => work.catch(() => {});
  return {
    failure(role, ref, error, signal) {
      if (isAbort(error, signal)) return;
      const message = describeModelError(error, ref);
      const row = cache.peek(role);
      const at = now();
      if (row?.lastError === message && row.lastErrorAt && at - row.lastErrorAt.getTime() < SAME_ERROR_WINDOW_MS) return;
      const when = new Date(at);
      cache.patch(role, { lastError: message, lastErrorAt: when });
      void background(store.recordError(role, message, when));
    },
    success(role) {
      if (!cache.peek(role)?.lastError) return;
      cache.patch(role, { lastError: null, lastErrorAt: null });
      void background(store.clearError(role));
    },
  };
}
