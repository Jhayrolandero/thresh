import "server-only";

import { DEFAULT_APP_BASE_URL } from "../domain/telegram-message";

type Env = Record<string, string | undefined>;

/** Where the app is reachable, for the Alerts link in a Telegram post. Not a secret. */
export function readAppBaseUrl(env: Env = process.env): string {
  return env.APP_BASE_URL?.trim() || DEFAULT_APP_BASE_URL;
}

/** The secret the cron route wants as "Authorization: Bearer <secret>". Null when unset: the route then refuses everyone. Never log it. */
export function readCronSecret(env: Env = process.env): string | null {
  return env.CRON_SECRET?.trim() || null;
}
