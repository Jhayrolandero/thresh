import { describe, expect, it, vi } from "vitest";

import { createModelSettingsCache } from "@/features/agent/application/model-settings-cache";
import type { ModelSettingsRow } from "@/features/agent/domain/model-settings";

const row = (over: Partial<ModelSettingsRow> = {}): ModelSettingsRow => ({
  role: "agent",
  provider: "openrouter",
  model: "x/y",
  updatedBy: "maya",
  updatedAt: new Date(0),
  lastError: null,
  lastErrorAt: null,
  ...over,
});

function setup(list = vi.fn(async () => [row()])) {
  let now = 1_000_000;
  const cache = createModelSettingsCache({ list, now: () => now, ttlMs: 30_000, failureTtlMs: 5_000 });
  return { list, cache, advance: (ms: number) => (now += ms) };
}

describe("createModelSettingsCache", () => {
  it("reads once per TTL, then again after it", async () => {
    const { list, cache, advance } = setup();
    await cache.row("agent");
    await cache.row("fast");
    advance(29_999);
    await cache.row("agent");
    expect(list).toHaveBeenCalledTimes(1);
    advance(2);
    await cache.row("agent");
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("shares one read between calls that arrive together", async () => {
    const { list, cache } = setup();
    await Promise.all([cache.row("agent"), cache.row("agent"), cache.row("fast")]);
    expect(list).toHaveBeenCalledTimes(1);
  });

  it("returns the row of a role, and null for a role with none", async () => {
    const { cache } = setup();
    expect(await cache.row("agent")).toMatchObject({ provider: "openrouter" });
    expect(await cache.row("fast")).toBeNull();
  });

  it("a failing read (no table, no database) reads as no rows, never throws, and is retried after the short wait", async () => {
    const list = vi.fn(async (): Promise<ModelSettingsRow[]> => {
      throw new Error("relation does not exist");
    });
    const { cache, advance } = setup(list);
    expect(await cache.row("agent")).toBeNull();
    await cache.row("agent");
    expect(list).toHaveBeenCalledTimes(1);
    advance(5_001);
    await cache.row("agent");
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("a read that throws before returning a promise is also soft", async () => {
    const { cache } = setup(vi.fn(() => {
      throw new Error("DATABASE_URL is not set");
    }));
    expect(await cache.row("agent")).toBeNull();
  });

  it("invalidate makes the next read go to the store", async () => {
    const { list, cache } = setup();
    await cache.row("agent");
    cache.invalidate();
    await cache.row("agent");
    expect(list).toHaveBeenCalledTimes(2);
  });

  it("patch updates a cached row, and makes one for a role that has none", async () => {
    const { cache } = setup();
    await cache.row("agent");
    cache.patch("agent", { lastError: "boom" });
    expect(cache.peek("agent")).toMatchObject({ provider: "openrouter", lastError: "boom" });
    cache.patch("fast", { lastError: "x" });
    expect(cache.peek("fast")).toMatchObject({ provider: null, model: null, lastError: "x" });
  });
});

describe("createModelSettingsCache under a slow or failing database", () => {
  it("a read that never answers still lets row() resolve within the read timeout (cold start: no override)", async () => {
    const cache = createModelSettingsCache({ list: () => new Promise<ModelSettingsRow[]>(() => {}), now: Date.now, readTimeoutMs: 20 });
    const started = Date.now();
    expect(await cache.row("agent")).toBeNull();
    expect(Date.now() - started).toBeLessThan(1000);
  });

  it("keeps the saved override when a later read fails, and when a later read times out", async () => {
    let now = 0;
    let mode: "ok" | "fail" | "hang" = "ok";
    const list = vi.fn(async (): Promise<ModelSettingsRow[]> => {
      if (mode === "fail") throw new Error("down");
      if (mode === "hang") return new Promise(() => {});
      return [row()];
    });
    const cache = createModelSettingsCache({ list, now: () => now, ttlMs: 30_000, failureTtlMs: 5_000, readTimeoutMs: 20 });
    expect(await cache.row("agent")).toMatchObject({ provider: "openrouter" });
    now += 30_001;
    mode = "fail";
    expect(await cache.row("agent")).toMatchObject({ provider: "openrouter" });
    now += 5_001;
    mode = "hang";
    expect(await cache.row("agent")).toMatchObject({ provider: "openrouter" });
  });

  it("invalidate wins over a read that was already in flight", async () => {
    let release: (rows: ModelSettingsRow[]) => void = () => {};
    const list = vi
      .fn<() => Promise<ModelSettingsRow[]>>()
      .mockImplementationOnce(() => new Promise((resolve) => (release = resolve)))
      .mockImplementation(async () => [row({ model: "fresh" })]);
    const cache = createModelSettingsCache({ list, now: Date.now });
    const stale = cache.row("agent");
    cache.invalidate();
    const fresh = await cache.row("agent");
    release([row({ model: "stale" })]);
    await stale;
    expect(fresh).toMatchObject({ model: "fresh" });
    expect(cache.peek("agent")).toMatchObject({ model: "fresh" });
  });
});
