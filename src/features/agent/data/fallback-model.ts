import { wrapLanguageModel, type LanguageModelMiddleware } from "ai";

import { fallbackReason } from "../domain/fallback-policy";

/** wrapLanguageModel always returns the current (V4) model spec. */
type Model = ReturnType<typeof wrapLanguageModel>;
type StreamResult = Awaited<ReturnType<Model["doStream"]>>;
type StreamPart = StreamResult["stream"] extends ReadableStream<infer P> ? P : never;

export type FallbackLog = (line: string) => void;

export type WithFallbackInput = {
  primary: Model;
  fallback: Model;
  /** Registry provider ids ("proxy", "openrouter"): what the log line names. */
  primaryId: string;
  fallbackId: string;
  log?: FallbackLog;
};

/**
 * Wraps a model so a usage limit, 5xx or unreachable provider retries the same
 * call once on `fallback`. Uses the AI SDK's model middleware, so every
 * generateText / streamText caller gets it with no code of its own.
 * Logs one line per fallback: provider ids and the reason only.
 */
export function withFallback(input: WithFallbackInput): Model {
  const { primary, fallback, primaryId, fallbackId, log = console.warn } = input;
  const announce = (reason: string) =>
    log(`[ai-fallback] ${primaryId} -> ${fallbackId} (${reason})`);

  const middleware: LanguageModelMiddleware = {
    specificationVersion: "v4",
    wrapGenerate: async ({ doGenerate, params }) => {
      try {
        return await doGenerate();
      } catch (error) {
        const reason = fallbackReason(error, params.abortSignal);
        if (!reason) throw error;
        announce(reason);
        return fallback.doGenerate(params);
      }
    },
    wrapStream: async ({ doStream, params }) => {
      try {
        const result = await doStream();
        const peeked = await peekForFailure(result.stream);
        if (!peeked.failure) return { ...result, stream: peeked.stream };
        const reason = fallbackReason(peeked.failure, params.abortSignal);
        if (!reason) return { ...result, stream: peeked.stream };
        announce(reason);
        await peeked.stream.cancel().catch(() => undefined);
        return fallback.doStream(params);
      } catch (error) {
        const reason = fallbackReason(error, params.abortSignal);
        if (!reason) throw error;
        announce(reason);
        return fallback.doStream(params);
      }
    },
  };

  return wrapLanguageModel({ model: primary, middleware });
}

/**
 * Providers can answer 200 and then put the failure in the first stream part.
 * Reads up to the first real part: if it is an error part, returns it as
 * `failure`. Either way `stream` replays everything that was read.
 */
async function peekForFailure(
  source: ReadableStream<StreamPart>,
): Promise<{ stream: ReadableStream<StreamPart>; failure?: unknown }> {
  const reader = source.getReader();
  const buffered: StreamPart[] = [];
  let finished = false;
  while (!finished) {
    const { done, value } = await reader.read();
    if (done) {
      finished = true;
      break;
    }
    buffered.push(value);
    if (value.type !== "stream-start") break;
  }

  const last = buffered[buffered.length - 1];
  const failure = last?.type === "error" ? last.error : undefined;
  const stream = new ReadableStream<StreamPart>({
    start(controller) {
      for (const part of buffered) controller.enqueue(part);
      if (finished) controller.close();
    },
    async pull(controller) {
      if (finished) return;
      const { done, value } = await reader.read();
      if (done) controller.close();
      else controller.enqueue(value);
    },
    cancel: (reason) => reader.cancel(reason),
  });
  return { stream, failure };
}
