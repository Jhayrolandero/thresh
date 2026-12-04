import { describe, expect, it } from "vitest";

import { DEFAULT_WATCH_INTERVAL_MS, watchIntervalMs, watchIntervalPhrase } from "@/features/watch/domain/watch-interval";

describe("watch interval", () => {
  it("defaults to five minutes when unset or unusable", () => {
    expect(watchIntervalMs(undefined)).toBe(DEFAULT_WATCH_INTERVAL_MS);
    expect(watchIntervalMs("")).toBe(DEFAULT_WATCH_INTERVAL_MS);
    expect(watchIntervalMs("soon")).toBe(DEFAULT_WATCH_INTERVAL_MS);
    expect(watchIntervalMs("500")).toBe(DEFAULT_WATCH_INTERVAL_MS);
  });

  it("reads a valid value as milliseconds", () => {
    expect(watchIntervalMs("60000")).toBe(60000);
  });

  it("says the pace as copy", () => {
    expect(watchIntervalPhrase(60_000)).toBe("every minute");
    expect(watchIntervalPhrase(300_000)).toBe("every 5 minutes");
    expect(watchIntervalPhrase(120_000)).toBe("every 2 minutes");
    expect(watchIntervalPhrase(90_000)).toBe("every 90 seconds");
    expect(watchIntervalPhrase(30_000)).toBe("every 30 seconds");
    expect(watchIntervalPhrase(1000)).toBe("every second");
  });
});
