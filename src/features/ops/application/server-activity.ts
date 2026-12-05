import "server-only";

import { after } from "next/server";

import { createServerDb } from "@/features/treasury/data/db/server-db";

import { ActivityRepository } from "../data/activity-repository";
import { createActivityRecorder, createAfterResponseRecorder, type RecordActivity, type ScheduleActivity } from "./record-activity";

/**
 * The real recorder: Neon, the clock, the server log. The database client is made inside the write, so
 * a missing DATABASE_URL is a swallowed failure like any other. It uses nothing tied to a request, so
 * the Telegram bot (outside Next) can call it too, in the background.
 */
export const recordActivity: RecordActivity = createActivityRecorder({
  store: { insert: async (events, now) => new ActivityRepository(createServerDb()).insert(events, now) },
  now: Date.now,
  log: (line) => console.warn(line),
});

/** For web actions and routes: records after the response, so the user's answer never waits for the database. */
export const recordAfterResponse: ScheduleActivity = createAfterResponseRecorder({ record: recordActivity, after });
