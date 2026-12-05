import { describe, expect, it, vi } from "vitest";

import { createActivityRecorder } from "@/features/ops/application/record-activity";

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
