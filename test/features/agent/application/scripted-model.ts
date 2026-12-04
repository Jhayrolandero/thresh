import { MockLanguageModelV4 } from "ai/test";
import { simulateReadableStream } from "ai";

type StreamPart = Awaited<ReturnType<MockLanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer P> ? P : never;

const usage = {
  inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 5, text: 5, reasoning: undefined },
};

export type ScriptedCall = { tool: string; input: Record<string, unknown> };
/** One model step: tool calls to make, or the final text. */
export type ScriptedStep = ScriptedCall[] | string;

/**
 * A mock model (AI SDK v7 MockLanguageModelV4) that plays a fixed script, one
 * entry per step. Records every prompt it was given in doStreamCalls.
 */
export function scriptedModel(script: ScriptedStep[]): MockLanguageModelV4 {
  let callId = 0;
  const chunksFor = (step: ScriptedStep): StreamPart[] =>
    typeof step === "string"
      ? [
          { type: "text-start", id: "t" },
          { type: "text-delta", id: "t", delta: step },
          { type: "text-end", id: "t" },
          { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage },
        ]
      : [
          ...step.map(
            (call): StreamPart => ({
              type: "tool-call",
              toolCallId: `call-${++callId}`,
              toolName: call.tool,
              input: JSON.stringify(call.input),
            }),
          ),
          { type: "finish", finishReason: { unified: "tool-calls", raw: undefined }, usage },
        ];
  return new MockLanguageModelV4({
    doStream: script.map((step) => ({ stream: simulateReadableStream({ chunks: chunksFor(step) }) })),
  });
}

/** A model whose provider is down: every call rejects. */
export function failingModel(): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doStream: async () => {
      throw new Error("connect ECONNREFUSED http://secret-proxy.test");
    },
  });
}

/** A model that never answers until aborted. */
export function stallingModel(): MockLanguageModelV4 {
  return new MockLanguageModelV4({
    doStream: ({ abortSignal }) =>
      new Promise((_, reject) => {
        abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
      }),
  });
}
