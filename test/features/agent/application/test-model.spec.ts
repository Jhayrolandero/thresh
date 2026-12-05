import { describe, expect, it, vi } from "vitest";

import { createModelTester } from "@/features/agent/application/test-model";

const REF = { providerId: "openrouter", modelId: "x/y" };
const model = {} as never;

describe("createModelTester", () => {
  it("reports ok with how long the call took", async () => {
    let now = 1000;
    const test = createModelTester({ modelFor: () => model, generate: async () => void (now += 812), now: () => now });
    expect(await test(REF)).toEqual({ ok: true, latencyMs: 812 });
  });

  it("shows the sanitized error of a typo'd model id", async () => {
    const test = createModelTester({
      modelFor: () => model,
      generate: async () => { throw { statusCode: 404, url: "http://secret.test/v1", data: { error: { code: "model_not_found", message: "No such model" } } }; },
      now: Date.now,
    });
    const outcome = await test(REF);
    expect(outcome).toEqual({ ok: false, error: "openrouter:x/y: HTTP 404 model_not_found: No such model" });
  });

  it("says so when there was no answer in time", async () => {
    const test = createModelTester({
      modelFor: () => model,
      generate: (_model, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(signal.reason))),
      now: Date.now,
      timeoutMs: 20,
    });
    expect(await test(REF)).toEqual({ ok: false, error: "No answer within 0 s." });
  });

  it("returns the error when the provider cannot be built, and calls nothing", async () => {
    const generate = vi.fn();
    const test = createModelTester({ modelFor: () => { throw new Error("openrouter is not registered"); }, generate, now: Date.now });
    expect(await test(REF)).toMatchObject({ ok: false });
    expect(generate).not.toHaveBeenCalled();
  });
});
