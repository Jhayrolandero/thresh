import "server-only";

import { createServerDb } from "@/features/treasury/data/db/server-db";

import { ActivityRepository } from "../data/activity-repository";
import { createActivityRecorder, type RecordActivity } from "./record-activity";

/**
 * The real recorder: Neon, the clock, the server log. The database client is made inside the write, so
 * a missing DATABASE_URL is a swallowed failure like any other. It uses nothing tied to a request, so
 * the Telegram bot (outside Next) can call it too.
 */
export const recordActivity: RecordActivity = createActivityRecorder({
  store: { insert: async (input, now) => new ActivityRepository(createServerDb()).insert(input, now) },
  now: Date.now,
  log: (line) => console.warn(line),
});
