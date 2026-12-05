import { generateText, streamText } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";

import { createSwitchableModel, type ResolveTarget } from "@/features/agent/application/switchable-model";
import type { ModelHealth } from "@/features/agent/application/model-health";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const okResult = { content: [{ type: "text" as const, text: "hi" }], finishReason: { unified: "stop" as const, raw: undefined }, usage, warnings: [] };
const REF_A = { providerId: "proxy", modelId: "a" };
const REF_B = { providerId: "openrouter", modelId: "b/c" };

function health() {
  return { failure: vi.fn<ModelHealth["failure"]>(), success: vi.fn<ModelHealth["success"]>() };
}
const okModel = () => new MockLanguageModelV4({ doGenerate: async () => okResult });
const target = (model: MockLanguageModelV4, ref = REF_A): ResolveTarget => async () => ({ model, ref });

describe("createSwitchableModel", () => {
  it("answers through the model the lookup returns, and reports success", async () => {
    const h = health();
    const inner = okModel();
    const { text } = await generateText({ model: createSwitchableModel("agent", target(inner), h), prompt: "hi", maxRetries: 0 });
    expect(text).toBe("hi");
    expect(inner.doGenerateCalls).toHaveLength(1);
    expect(h.success).toHaveBeenCalledWith("agent");
    expect(h.failure).not.toHaveBeenCalled();
  });

  it("looks the target up on every call, so a switch takes effect on the next call", async () => {
    const a = okModel();
    const b = okModel();
    let current = a;
    const model = createSwitchableModel("fast", async () => ({ model: current, ref: REF_A }), health());
    await generateText({ model, prompt: "1", maxRetries: 0 });
    current = b;
    await generateText({ model, prompt: "2", maxRetries: 0 });
    expect([a.doGenerateCalls.length, b.doGenerateCalls.length]).toEqual([1, 1]);
  });

  it("records a failure and rethrows it: no other provider is tried", async () => {
    const h = health();
    const error = Object.assign(new Error("limit"), { statusCode: 429 });
    const failing = new MockLanguageModelV4({ doGenerate: async () => { throw error; } });
    const other = okModel();
    const resolve = vi.fn(async () => ({ model: failing, ref: REF_B }));
    await expect(generateText({ model: createSwitchableModel("agent", resolve, h), prompt: "hi", maxRetries: 0 })).rejects.toBe(error);
    expect(h.failure).toHaveBeenCalledWith("agent", REF_B, error, undefined);
    expect(h.success).not.toHaveBeenCalled();
    expect(failing.doGenerateCalls).toHaveLength(1);
    expect(other.doGenerateCalls).toHaveLength(0);
  });

  it("fails the call when the role cannot be served, without recording a model failure", async () => {
    const h = health();
    const model = createSwitchableModel("agent", async () => { throw new Error("AI_MODEL_AGENT points at provider x"); }, h);
    await expect(generateText({ model, prompt: "hi", maxRetries: 0 })).rejects.toThrow(/AI_MODEL_AGENT/);
    expect(h.failure).not.toHaveBeenCalled();
  });

  it("streams parts through unchanged and reports success when the stream finishes", async () => {
    const h = health();
    const inner = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "text-start", id: "t" });
            controller.enqueue({ type: "text-delta", id: "t", delta: "hello" });
            controller.enqueue({ type: "text-end", id: "t" });
            controller.enqueue({ type: "finish", finishReason: { unified: "stop", raw: undefined }, usage });
            controller.close();
          },
        }),
      }),
    });
    const result = streamText({ model: createSwitchableModel("agent", target(inner), h), prompt: "hi", maxRetries: 0 });
    expect(await result.text).toBe("hello");
    expect(h.success).toHaveBeenCalledWith("agent");
    expect(h.failure).not.toHaveBeenCalled();
  });

  it("records an error part inside a stream as a failure, and not as a success", async () => {
    const h = health();
    const vendor = { statusCode: 429, message: "limit" };
    const inner = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "error", error: vendor });
            controller.enqueue({ type: "finish", finishReason: { unified: "error", raw: undefined }, usage });
            controller.close();
          },
        }),
      }),
    });
    const result = streamText({ model: createSwitchableModel("agent", target(inner, REF_B), h), prompt: "hi", maxRetries: 0, onError: () => {} });
    await result.consumeStream();
    expect(h.failure).toHaveBeenCalledTimes(1);
    expect(h.failure).toHaveBeenCalledWith("agent", REF_B, vendor, undefined);
    expect(h.success).not.toHaveBeenCalled();
  });

  it("records a stream that errors while it is read", async () => {
    const h = health();
    const boom = Object.assign(new Error("socket hang up"), { statusCode: 502 });
    const inner = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "text-start", id: "t" });
            controller.error(boom);
          },
        }),
      }),
    });
    const { stream } = await createSwitchableModel("agent", target(inner, REF_B), h).doStream({ prompt: [] });
    const reader = stream.getReader();
    await expect(reader.read()).rejects.toBe(boom);
    expect(h.failure).toHaveBeenCalledWith("agent", REF_B, boom, undefined);
    expect(h.success).not.toHaveBeenCalled();
  });

  it("treats a finish with reason error as a failure and does not clear the last error", async () => {
    const h = health();
    const inner = new MockLanguageModelV4({
      doStream: async () => ({
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue({ type: "finish", finishReason: { unified: "error", raw: undefined }, usage });
            controller.close();
          },
        }),
      }),
    });
    const { stream } = await createSwitchableModel("agent", target(inner), h).doStream({ prompt: [] });
    const reader = stream.getReader();
    while (!(await reader.read()).done);
    expect(h.failure).toHaveBeenCalledTimes(1);
    expect(h.success).not.toHaveBeenCalled();
  });

  it("records a stream that cannot even start", async () => {
    const h = health();
    const error = new Error("down");
    const inner = new MockLanguageModelV4({ doStream: async () => { throw error; } });
    const result = streamText({ model: createSwitchableModel("fast", target(inner), h), prompt: "hi", maxRetries: 0, onError: () => {} });
    await result.consumeStream();
    expect(h.failure).toHaveBeenCalledWith("fast", REF_A, error, undefined);
  });

  it("takes supportedUrls from the model in use", async () => {
    const inner = new MockLanguageModelV4({ supportedUrls: { "image/*": [/^https:/] } });
    const model = createSwitchableModel("agent", target(inner), health());
    expect(await model.supportedUrls).toEqual({ "image/*": [/^https:/] });
  });
});
