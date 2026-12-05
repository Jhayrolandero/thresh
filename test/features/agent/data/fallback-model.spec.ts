import { APICallError, generateText, streamText, simulateReadableStream } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";

import { withFallback } from "@/features/agent/data/fallback-model";

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
type Part = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer P> ? P : never;
const stop = { unified: "stop" as const, raw: undefined };

const apiError = (statusCode?: number, responseBody?: string) =>
  new APICallError({ message: "failed secret-prompt-text", url: "http://secret-proxy.test", requestBodyValues: {}, statusCode, responseBody });

/** A model that answers `text`, or throws `error` from doGenerate / doStream. */
function fakeModel(modelId: string, outcome: { text: string } | { error: unknown } | { errorPart: unknown }) {
  return new MockLanguageModelV4({
    provider: modelId,
    modelId,
    doGenerate: async () => {
      if ("error" in outcome) throw outcome.error;
      if ("errorPart" in outcome) throw new Error("not used");
      return {
        content: [{ type: "text", text: outcome.text }],
        finishReason: stop,
        usage,
        warnings: [],
        response: { modelId },
      };
    },
    doStream: async () => {
      if ("error" in outcome) throw outcome.error;
      const chunks: Part[] =
        "errorPart" in outcome
          ? [{ type: "stream-start" as const, warnings: [] }, { type: "error" as const, error: outcome.errorPart }]
          : [
              { type: "stream-start" as const, warnings: [] },
              { type: "text-start" as const, id: "t" },
              { type: "text-delta" as const, id: "t", delta: outcome.text },
              { type: "text-end" as const, id: "t" },
              { type: "finish" as const, finishReason: stop, usage },
            ];
      return { stream: simulateReadableStream({ chunks }) };
    },
  });
}

function setup(primaryOutcome: Parameters<typeof fakeModel>[1]) {
  const primary = fakeModel("primary-model", primaryOutcome);
  const fallback = fakeModel("fallback-model", { text: "from fallback" });
  const lines: string[] = [];
  const model = withFallback({ primary, fallback, primaryId: "proxy", fallbackId: "openrouter", log: (l) => lines.push(l) });
  return { primary, fallback, model, lines };
}

const generate = (model: ReturnType<typeof setup>["model"]) => generateText({ model, prompt: "hi", maxRetries: 0 });
const stream = async (model: ReturnType<typeof setup>["model"]) => {
  const result = streamText({ model, prompt: "hi", maxRetries: 0, onError: () => undefined });
  return result.text;
};

describe("withFallback (generate)", () => {
  it("passes the primary's answer through and logs nothing when it works", async () => {
    const { model, fallback, lines } = setup({ text: "from primary" });
    expect((await generate(model)).text).toBe("from primary");
    expect(fallback.doGenerateCalls).toHaveLength(0);
    expect(lines).toEqual([]);
  });

  it.each([
    ["a 429", apiError(429), "429"],
    ["usage_limit_reached", apiError(429, '{"error":{"type":"usage_limit_reached"}}'), "usage_limit_reached"],
    ["a 5xx", apiError(502), "502"],
    ["a connection error", Object.assign(new Error("connect ECONNREFUSED 127.0.0.1:8317"), { code: "ECONNREFUSED" }), "connection"],
  ])("falls back on %s and logs one line with ids and reason only", async (_name, error, reason) => {
    const { model, fallback, lines } = setup({ error });
    const result = await generate(model);
    expect(result.text).toBe("from fallback");
    expect(result.response.modelId).toBe("fallback-model");
    expect(fallback.doGenerateCalls).toHaveLength(1);
    expect(lines).toEqual([`[ai-fallback] proxy -> openrouter (${reason})`]);
    expect(lines[0]).not.toMatch(/secret/);
  });

  it.each([400, 401, 403])("does not fall back on %i: the error surfaces", async (status) => {
    const { model, fallback, lines } = setup({ error: apiError(status) });
    await expect(generate(model)).rejects.toMatchObject({ statusCode: status });
    expect(fallback.doGenerateCalls).toHaveLength(0);
    expect(lines).toEqual([]);
  });

  it("surfaces the fallback's own error when both fail", async () => {
    const primary = fakeModel("p", { error: apiError(429) });
    const fallback = fakeModel("f", { error: apiError(401) });
    const model = withFallback({ primary, fallback, primaryId: "proxy", fallbackId: "openrouter", log: () => undefined });
    await expect(generate(model)).rejects.toMatchObject({ statusCode: 401 });
  });

  it("does not fall back when the caller aborted", async () => {
    const { model, fallback } = setup({ error: apiError(503) });
    const controller = new AbortController();
    controller.abort();
    await expect(generateText({ model, prompt: "hi", maxRetries: 0, abortSignal: controller.signal })).rejects.toBeDefined();
    expect(fallback.doGenerateCalls).toHaveLength(0);
  });
});

describe("withFallback (stream)", () => {
  it("streams the primary's answer when it works", async () => {
    const { model, fallback, lines } = setup({ text: "from primary" });
    expect(await stream(model)).toBe("from primary");
    expect(fallback.doStreamCalls).toHaveLength(0);
    expect(lines).toEqual([]);
  });

  it("falls back when the call itself fails with a 429", async () => {
    const { model, lines } = setup({ error: apiError(429) });
    expect(await stream(model)).toBe("from fallback");
    expect(lines).toEqual(["[ai-fallback] proxy -> openrouter (429)"]);
  });

  it("falls back when the first stream part is a usage-limit error", async () => {
    const { model, lines } = setup({ errorPart: { type: "usage_limit_reached", message: "limit" } });
    expect(await stream(model)).toBe("from fallback");
    expect(lines).toEqual(["[ai-fallback] proxy -> openrouter (usage_limit_reached)"]);
  });

  it("does not fall back on a 401 from the stream call", async () => {
    const { model, fallback } = setup({ error: apiError(401) });
    await expect(
      streamText({ model, prompt: "hi", maxRetries: 0, onError: () => undefined }).text,
    ).rejects.toBeDefined();
    expect(fallback.doStreamCalls).toHaveLength(0);
  });
});
