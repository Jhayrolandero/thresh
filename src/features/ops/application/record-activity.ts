import type { ActivityInput } from "../domain/activity";

/** One action, or a batch that is written as one. */
export type ActivityEvents = ActivityInput | ActivityInput[];

/** Records actions. Never throws and never waits past one short deadline: a failed or hanging write must not fail or slow anything. */
export type RecordActivity = (events: ActivityEvents) => Promise<void>;

/** Starts recording and returns at once: the caller never waits for the write. */
export type ScheduleActivity = (events: ActivityEvents) => void;

export type ActivityStore = { insert(events: ActivityEvents, now: Date): Promise<void> };

/** One deadline for the whole write (a batch included); after it the action goes on without it. */
export const RECORD_TIMEOUT_MS = 2000;

export type RecorderDeps = {
  store: ActivityStore;
  now: () => number;
  /** Where a failure is noted; given words with no secrets (the action and the error's name). */
  log: (line: string) => void;
  timeoutMs?: number;
};

const actionsOf = (events: ActivityEvents) => (Array.isArray(events) ? events : [events]).map((e) => e.action).join(", ");

export function createActivityRecorder(deps: RecorderDeps): RecordActivity {
  const timeoutMs = deps.timeoutMs ?? RECORD_TIMEOUT_MS;
  return async (events) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timeout = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), timeoutMs);
    });
    try {
      const outcome = await Promise.race([deps.store.insert(events, new Date(deps.now())).then(() => "done" as const), timeout]);
      if (outcome === "timeout") deps.log(`activity: recording "${actionsOf(events)}" took over ${timeoutMs} ms, going on without it`);
    } catch (error) {
      // A driver error can carry hosts or credentials: only its name is logged.
      deps.log(`activity: couldn't record "${actionsOf(events)}" (${error instanceof Error ? error.name : "unknown error"})`);
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * Starts a recording and does not wait for it, whatever the recorder does: it is meant never to throw or
 * reject, but a change that is already made must not turn into a failure (or a crash) if it does.
 */
export function recordInBackground(record: RecordActivity | undefined, events: ActivityEvents): void {
  try {
    void record?.(events)?.catch(() => {});
  } catch {
    // Nothing to tell the user: the action succeeded.
  }
}

/** Runs work after the response is sent (Next's after); throws outside a request. */
export type AfterResponse = (work: () => Promise<void>) => void;

/**
 * The web path: recording is scheduled for after the response, so the user's result never waits for it.
 * Outside a request (where `after` throws) it runs in the background instead.
 */
export function createAfterResponseRecorder(deps: { record: RecordActivity; after: AfterResponse }): ScheduleActivity {
  return (events) => {
    try {
      deps.after(() => deps.record(events));
    } catch {
      recordInBackground(deps.record, events);
    }
  };
}
