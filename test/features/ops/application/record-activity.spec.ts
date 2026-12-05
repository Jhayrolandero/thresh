import { describe, expect, it, vi } from "vitest";

import { createActivityRecorder, createAfterResponseRecorder, recordInBackground, type RecordActivity } from "@/features/ops/application/record-activity";

const NOW = Date.UTC(2026, 11, 5, 12);

describe("createActivityRecorder", () => {
  it("writes the event with the clock's time", async () => {
    const insert = vi.fn(async () => undefined);
    const record = createActivityRecorder({ store: { insert }, now: () => NOW, log: vi.fn() });
    await record({ action: "rule_add", wallet: "maya", detail: "Keep 30% in stables" });
    expect(insert).toHaveBeenCalledWith({ action: "rule_add", wallet: "maya", detail: "Keep 30% in stables" }, new Date(NOW));
  });

  it("swallows a failed write and logs the action and the error's name, never its text", async () => {
    const log = vi.fn();
    const record = createActivityRecorder({
      store: { insert: async () => Promise.reject(Object.assign(new Error("connect postgres://user:hunter2@host/db failed"), { name: "NeonDbError" })) },
      now: () => NOW,
      log,
    });
    await expect(record({ action: "login", wallet: "maya" })).resolves.toBeUndefined();
    expect(log).toHaveBeenCalledTimes(1);
    const line = String(log.mock.calls[0][0]);
    expect(line).toContain("login");
    expect(line).toContain("NeonDbError");
    expect(line).not.toContain("hunter2");
    expect(line).not.toContain("postgres");
  });

  it("swallows a store that throws before it returns a promise", async () => {
    const record = createActivityRecorder({
      store: {
        insert: () => {
          throw new Error("DATABASE_URL is not set");
        },
      },
      now: () => NOW,
      log: vi.fn(),
    });
    await expect(record({ action: "watch", wallet: "maya" })).resolves.toBeUndefined();
  });

  it("does not hold the action up for a write that hangs", async () => {
    const log = vi.fn();
    const record = createActivityRecorder({ store: { insert: () => new Promise(() => undefined) }, now: () => NOW, log, timeoutMs: 20 });
    const started = Date.now();
    await record({ action: "rename", wallet: "maya" });
    expect(Date.now() - started).toBeLessThan(1000);
    expect(String(log.mock.calls[0][0])).toContain("rename");
  });
});

describe("a batch has one deadline", () => {
  it("is written as one call, and a hanging write holds it for one timeout, not one per event", async () => {
    const insert = vi.fn(() => new Promise<void>(() => undefined));
    const log = vi.fn();
    const record = createActivityRecorder({ store: { insert }, now: () => NOW, log, timeoutMs: 30 });
    const started = Date.now();
    await record([{ action: "watch", wallet: "maya" }, { action: "rule_add", wallet: "maya" }, { action: "rule_add", wallet: "maya" }]);
    expect(Date.now() - started).toBeLessThan(500);
    expect(insert).toHaveBeenCalledTimes(1);
    expect(String(log.mock.calls[0][0])).toContain("watch, rule_add, rule_add");
  });
});

describe("recordInBackground", () => {
  it("returns at once for a recorder that never finishes", () => {
    const record = vi.fn<RecordActivity>(() => new Promise(() => undefined));
    expect(recordInBackground(record, { action: "rename" })).toBeUndefined();
    expect(record).toHaveBeenCalledOnce();
  });
  it("swallows a recorder that rejects or throws, and does nothing without one", async () => {
    expect(() => recordInBackground(async () => Promise.reject(new Error("x")), { action: "rename" })).not.toThrow();
    expect(() => recordInBackground(() => { throw new Error("x"); }, { action: "rename" })).not.toThrow();
    expect(() => recordInBackground(undefined, { action: "rename" })).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0)); // an unhandled rejection would fail the run here
  });
});

describe("createAfterResponseRecorder", () => {
  it("hands the write to after() and returns without running it", () => {
    const record = vi.fn<RecordActivity>(async () => undefined);
    const queued: (() => Promise<void>)[] = [];
    createAfterResponseRecorder({ record, after: (work) => void queued.push(work) })({ action: "login", wallet: "maya" });
    expect(record).not.toHaveBeenCalled();
    void queued[0]();
    expect(record).toHaveBeenCalledWith({ action: "login", wallet: "maya" });
  });
  it("outside a request (after throws) records in the background instead", () => {
    const record = vi.fn<RecordActivity>(async () => undefined);
    createAfterResponseRecorder({ record, after: () => { throw new Error("outside a request scope"); } })({ action: "login", wallet: "maya" });
    expect(record).toHaveBeenCalledOnce();
  });
});
