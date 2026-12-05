import type { LanguageModel } from "ai";

import type { ModelRef, ModelRole } from "../domain/model-role";
import type { ModelHealth } from "./model-health";

export type LanguageModelV4 = Extract<LanguageModel, { specificationVersion: "v4" }>;
type StreamPart = Awaited<ReturnType<LanguageModelV4["doStream"]>>["stream"] extends ReadableStream<infer P> ? P : never;
type CallOptions = Parameters<LanguageModelV4["doGenerate"]>[0];

/** The model a role points at right now. Rejects when the role cannot be served (its provider is not set up). */
export type ResolveTarget = (role: ModelRole) => Promise<{ model: LanguageModelV4; ref: ModelRef }>;

/**
 * A model that picks its provider and model per call: getModel(role) stays sync, and a switch made on /admin
 * takes effect on the next call (within the settings TTL). It delegates to exactly one model and never tries
 * another: a failure is recorded and rethrown as it is.
 */
export function createSwitchableModel(role: ModelRole, resolve: ResolveTarget, health: ModelHealth): LanguageModelV4 {
  return {
    specificationVersion: "v4",
    provider: "thresh-switch",
    modelId: role,
    get supportedUrls() {
      return resolve(role).then(({ model }) => model.supportedUrls);
    },

    async doGenerate(options: CallOptions) {
      const { model, ref } = await resolve(role);
      try {
        const result = await model.doGenerate(options);
        health.success(role);
        return result;
      } catch (error) {
        health.failure(role, ref, error, options.abortSignal);
        throw error;
      }
    },

    async doStream(options: CallOptions) {
      const { model, ref } = await resolve(role);
      let result: Awaited<ReturnType<LanguageModelV4["doStream"]>>;
      try {
        result = await model.doStream(options);
      } catch (error) {
        health.failure(role, ref, error, options.abortSignal);
        throw error;
      }
      // A stream reports a failed call as an error part, a finish with reason "error", or by erroring itself:
      // watch for all three and pass every part on unchanged.
      let failed = false;
      const fail = (error: unknown) => {
        if (failed) return;
        failed = true;
        health.failure(role, ref, error, options.abortSignal);
      };
      const reader = result.stream.getReader();
      const watched = new ReadableStream<StreamPart>({
        async pull(controller) {
          try {
            const { done, value } = await reader.read();
            if (done) return controller.close();
            if (value.type === "error") fail(value.error);
            else if (value.type === "finish") {
              if (value.finishReason?.unified === "error") fail(Object.assign(new Error("finish reason error"), { name: "FinishReasonError" }));
              else if (!failed) health.success(role);
            }
            controller.enqueue(value);
          } catch (error) {
            fail(error);
            controller.error(error);
          }
        },
        cancel: (reason) => reader.cancel(reason),
      });
      return { ...result, stream: watched };
    },
  };
}
