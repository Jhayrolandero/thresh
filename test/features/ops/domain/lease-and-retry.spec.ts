import { describe, expect, it } from "vitest";

import { canClearLease, leaseState } from "@/features/ops/domain/lease";
import { canRetryPost, retryNote, triesOf } from "@/features/ops/domain/post-retry";
import { NEW_WINDOW_MS } from "@/features/watch/domain/alert";

const NOW = Date.UTC(2026, 11, 5, 12);

describe("lease", () => {
  it("free with no lease, held while its time is ahead, stuck once it has run out", () => {
    expect(leaseState(null, NOW)).toBe("free");
    expect(leaseState(new Date(NOW + 1000), NOW)).toBe("held");
    expect(leaseState(new Date(NOW), NOW)).toBe("held"); // the tick treats a lease as live until it is past
    expect(leaseState(new Date(NOW - 1), NOW)).toBe("stuck");
  });
  it("only a stuck lease can be cleared", () => {
    expect(canClearLease(null, NOW)).toBe(false);
    expect(canClearLease(new Date(NOW + 60_000), NOW)).toBe(false);
    expect(canClearLease(new Date(NOW - 60_000), NOW)).toBe(true);
  });
});

describe("retry eligibility", () => {
  const base = { status: "failed_3" as const, createdAtMs: NOW - 60_000, linked: true };
  it("failed_3, still linked, inside the posting window", () => {
    expect(canRetryPost(base, NOW)).toBe(true);
  });
  it("not before it gave up", () => {
    expect(canRetryPost({ ...base, status: "failed_1" }, NOW)).toBe(false);
    expect(canRetryPost({ ...base, status: "failed_2" }, NOW)).toBe(false);
    expect(canRetryPost({ ...base, status: "posted" }, NOW)).toBe(false);
    expect(canRetryPost({ ...base, status: "pending" }, NOW)).toBe(false);
  });
  it("not when the treasury has no group any more", () => {
    expect(canRetryPost({ ...base, linked: false }, NOW)).toBe(false);
  });
  it("not past the window the watch loop posts within (it would sit as pending for good)", () => {
    expect(canRetryPost({ ...base, createdAtMs: NOW - NEW_WINDOW_MS + 1 }, NOW)).toBe(true);
    expect(canRetryPost({ ...base, createdAtMs: NOW - NEW_WINDOW_MS }, NOW)).toBe(false);
  });
  it("says why a gave-up post has no button, and says nothing for the others", () => {
    expect(retryNote({ ...base, createdAtMs: NOW - 2 * NEW_WINDOW_MS }, NOW)).toBe("Older than a day");
    expect(retryNote({ ...base, linked: false }, NOW)).toBe("No group linked");
    expect(retryNote(base, NOW)).toBeNull();
    expect(retryNote({ ...base, status: "failed_1" }, NOW)).toBeNull();
  });
  it("counts the tries from the status", () => {
    expect(triesOf("failed_2")).toBe(2);
    expect(triesOf("posted")).toBeNull();
  });
});
