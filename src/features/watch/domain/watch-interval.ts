/** The watch loop's pace when WATCH_INTERVAL_MS is unset or unusable: five minutes. */
export const DEFAULT_WATCH_INTERVAL_MS = 300_000;

const MIN_WATCH_INTERVAL_MS = 1000;
const MINUTE_MS = 60_000;

/** WATCH_INTERVAL_MS as milliseconds. Unset, not a number, or under one second falls back to the default. */
export function watchIntervalMs(raw: string | undefined): number {
  const value = Number(raw);
  return Number.isFinite(value) && value >= MIN_WATCH_INTERVAL_MS ? value : DEFAULT_WATCH_INTERVAL_MS;
}

/** The pace as copy: "every minute", "every 5 minutes", or "every 90 seconds" when it is not a whole number of minutes. */
export function watchIntervalPhrase(ms: number): string {
  if (ms === MINUTE_MS) return "every minute";
  if (ms > MINUTE_MS && ms % MINUTE_MS === 0) return `every ${ms / MINUTE_MS} minutes`;
  const seconds = Math.round(ms / 1000);
  return seconds === 1 ? "every second" : `every ${seconds} seconds`;
}
