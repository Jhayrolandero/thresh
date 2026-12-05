import type { ModelRole } from "../domain/model-role";
import type { ModelSettingsRow } from "../domain/model-settings";

/** How long a process trusts the rows it read: a change made on /admin reaches the web, the bot and the watch within this. */
export const SETTINGS_TTL_MS = 30_000;
/** After a failed read (no table yet, no database) the next try waits only this long, so an outage is not hammered. */
export const SETTINGS_FAILURE_TTL_MS = 10_000;
/** A stalled database read must not hold up every model call that waits on it. */
export const SETTINGS_READ_TIMEOUT_MS = 1_500;
/** The first read of a process has nothing to fall back on, so it may take longer (a cold database took 2.3 s). */
export const SETTINGS_FIRST_READ_TIMEOUT_MS = 5_000;
/** The wait before the first read's one retry. */
export const SETTINGS_FIRST_RETRY_BACKOFF_MS = 300;

/** The settings were never read, so which model an ops switch picked is unknown: the model call fails rather than use .env. */
export class ModelSettingsUnavailableError extends Error {
  constructor() {
    super("AI model settings unavailable");
    this.name = "ModelSettingsUnavailableError";
  }
}

export type SettingsCacheDeps = {
  list(): Promise<ModelSettingsRow[]>;
  now(): number;
  ttlMs?: number;
  failureTtlMs?: number;
  /** A read that takes longer is given up on (the previous rows stay). */
  readTimeoutMs?: number;
  /** The same for a process that has not read the settings yet. */
  firstReadTimeoutMs?: number;
  firstRetryBackoffMs?: number;
};

export type ModelSettingsCache = {
  /**
   * The role's row, or null when it has none (an empty table is "no override"). After one successful read a failed or
   * slow read is not an error: the rows read before stay in force. Before any successful read a failure throws
   * ModelSettingsUnavailableError: an ops switch may exist that we cannot see, and guessing .env would ignore it.
   */
  row(role: ModelRole): Promise<ModelSettingsRow | null>;
  /** The row as last read, without reading again. */
  peek(role: ModelRole): ModelSettingsRow | null;
  /** Updates the cached row (making one if the role has none) after a write this process made, so it does not wait for the TTL. */
  patch(role: ModelRole, change: Partial<ModelSettingsRow>): void;
  /** Forgets everything: the next read goes to the store. */
  invalidate(): void;
};

/**
 * The settings rows, read at most once per TTL however many calls ask at once. Once a read has succeeded, reading
 * never throws and never waits past the read timeout: a failed read keeps the previous rows, so a saved override is
 * never dropped by an outage. Until then (a cold process) the first read gets a longer timeout and one retry, and if
 * it still fails row() throws instead of resolving to .env.
 */
export function createModelSettingsCache(deps: SettingsCacheDeps): ModelSettingsCache {
  const ttlMs = deps.ttlMs ?? SETTINGS_TTL_MS;
  const failureTtlMs = deps.failureTtlMs ?? SETTINGS_FAILURE_TTL_MS;
  const readTimeoutMs = deps.readTimeoutMs ?? SETTINGS_READ_TIMEOUT_MS;
  const firstReadTimeoutMs = deps.firstReadTimeoutMs ?? SETTINGS_FIRST_READ_TIMEOUT_MS;
  const firstRetryBackoffMs = deps.firstRetryBackoffMs ?? SETTINGS_FIRST_RETRY_BACKOFF_MS;
  let rows = new Map<ModelRole, ModelSettingsRow>();
  /** True after the first successful read (an empty table counts). */
  let loaded = false;
  let expiresAt = 0;
  let inFlight: Promise<void> | null = null;
  /** Bumped by invalidate(): a read that started before it must not overwrite what came after. */
  let generation = 0;

  const readWithTimeout = (readTimeoutMs: number): Promise<ModelSettingsRow[]> => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => reject(new Error("settings read timed out")), readTimeoutMs);
    });
    return Promise.race([Promise.resolve().then(() => deps.list()), timeout]).finally(() => clearTimeout(timer));
  };

  /** Before any successful read: a longer wait, and one more try after a short backoff. */
  const firstRead = async (): Promise<ModelSettingsRow[]> => {
    try {
      return await readWithTimeout(firstReadTimeoutMs);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, firstRetryBackoffMs));
      return readWithTimeout(firstReadTimeoutMs);
    }
  };

  const refresh = (): Promise<void> => {
    const started = generation;
    const current: Promise<void> = (loaded ? readWithTimeout(readTimeoutMs) : firstRead())
      .then((list) => {
        if (started !== generation) return;
        rows = new Map(list.map((row) => [row.role, row]));
        loaded = true;
        expiresAt = deps.now() + ttlMs;
      })
      .catch(() => {
        if (started !== generation) return;
        // Keep the rows we have: dropping an override here would quietly send the role to .env.
        expiresAt = deps.now() + failureTtlMs;
      })
      .finally(() => {
        if (inFlight === current) inFlight = null;
      });
    inFlight = current;
    return current;
  };

  return {
    async row(role) {
      if (deps.now() >= expiresAt) await (inFlight ?? refresh());
      if (!loaded) throw new ModelSettingsUnavailableError();
      return rows.get(role) ?? null;
    },
    peek: (role) => rows.get(role) ?? null,
    patch(role, change) {
      const current = rows.get(role) ?? { role, provider: null, model: null, updatedBy: null, updatedAt: new Date(deps.now()), lastError: null, lastErrorAt: null };
      rows.set(role, { ...current, ...change });
    },
    invalidate() {
      generation += 1;
      expiresAt = 0;
      inFlight = null;
    },
  };
}
