import type { ActivityInput } from "../domain/activity";

/** Records one action. Never throws and never waits long: a failed write must not fail or slow the user's action. */
export type RecordActivity = (input: ActivityInput) => Promise<void>;

export type ActivityStore = { insert(input: ActivityInput, now: Date): Promise<void> };

/** An activity write gets this long; after it the action goes on without it. */
export const RECORD_TIMEOUT_MS = 2000;

export type RecorderDeps = {
  store: ActivityStore;
  now: () => number;
  /** Where a failure is noted; given words with no secrets (the action and the error's name). */
  log: (line: string) => void;
  timeoutMs?: number;
};

export function createActivityRecorder(deps: RecorderDeps): RecordActivity {
  const timeoutMs = deps.timeoutMs ?? RECORD_TIMEOUT_MS;
  return async (input) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    try {
      const outcome = await Promise.race([deps.store.insert(input, new Date(deps.now())).then(() => "done" as const), timeout]);
      if (outcome === "timeout") deps.log(`activity: recording "${input.action}" took over ${timeoutMs} ms, going on without it`);
    } catch (error) {
      // A driver error can carry hosts or credentials: only its name is logged.
      deps.log(`activity: couldn't record "${input.action}" (${error instanceof Error ? error.name : "unknown error"})`);
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Records through an optional recorder, whatever it does: a recorder is meant never to throw, but a
 * change that is already made must not turn into a failure if one does.
 */
export async function recordSafely(record: RecordActivity | undefined, input: ActivityInput): Promise<void> {
  try {
    await record?.(input);
  } catch {
    // Nothing to tell the user: the action succeeded.
  }
}
