import { describe, expect, it, vi } from "vitest";

import { createModelHealth, SAME_ERROR_WINDOW_MS } from "@/features/agent/application/model-health";
import { createModelSettingsCache } from "@/features/agent/application/model-settings-cache";
import type { ModelSettingsRow } from "@/features/agent/domain/model-settings";

const REF = { providerId: "proxy", modelId: "gpt-6" };
const limit = { statusCode: 429, data: { error: { code: "usage_limit_reached", message: "The usage limit has been reached" } } };

function setup(rows: ModelSettingsRow[] = []) {
  let now = 5_000_000;
  const store = { recordError: vi.fn(async () => undefined), clearError: vi.fn(async () => undefined) };
  const cache = createModelSettingsCache({ list: async () => rows, now: () => now });
  const health = createModelHealth({ store, cache, now: () => now });
  return { store, cache, health, advance: (ms: number) => (now += ms) };
}

describe("createModelHealth", () => {
  it("records a failure as a short sanitized note with the time, on a role that has no row yet", async () => {
    const { store, health } = setup();
    health.failure("agent", REF, limit);
    expect(store.recordError).toHaveBeenCalledWith("agent", "proxy:gpt-6: HTTP 429 usage_limit_reached: The usage limit has been reached", new Date(5_000_000));
  });

  it("does not write the same failure again inside the window, but does after it", () => {
    const { store, health, advance } = setup();
    health.failure("agent", REF, limit);
    health.failure("agent", REF, limit);
    expect(store.recordError).toHaveBeenCalledTimes(1);
    advance(SAME_ERROR_WINDOW_MS + 1);
    health.failure("agent", REF, limit);
    expect(store.recordError).toHaveBeenCalledTimes(2);
  });

  it("ignores an abort", () => {
    const { store, health } = setup();
    health.failure("agent", REF, { name: "AbortError" });
    health.failure("agent", REF, new Error("x"), AbortSignal.abort());
    expect(store.recordError).not.toHaveBeenCalled();
  });

  it("clears the error on the next success, and only then (a clean row is never written)", () => {
    const { store, health } = setup();
    health.success("agent");
    expect(store.clearError).not.toHaveBeenCalled();
    health.failure("agent", REF, limit);
    health.success("agent");
    health.success("agent");
    expect(store.clearError).toHaveBeenCalledTimes(1);
    expect(store.clearError).toHaveBeenCalledWith("agent");
  });

  it("clears an error that was read from the table", async () => {
    const stored: ModelSettingsRow = { role: "fast", provider: null, model: null, updatedBy: null, updatedAt: new Date(0), lastError: "old", lastErrorAt: new Date(0) };
    const { store, cache, health } = setup([stored]);
    await cache.row("fast");
    health.success("fast");
    expect(store.clearError).toHaveBeenCalledWith("fast");
  });

  it("never throws or rejects loudly when the store fails", async () => {
    const store = { recordError: vi.fn(async () => { throw new Error("no table"); }), clearError: vi.fn(async () => { throw new Error("no table"); }) };
    const cache = createModelSettingsCache({ list: async () => [], now: Date.now });
    const health = createModelHealth({ store, cache, now: Date.now });
    expect(() => health.failure("agent", REF, limit)).not.toThrow();
    expect(() => health.success("agent")).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
