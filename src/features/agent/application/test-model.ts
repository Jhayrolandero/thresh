import type { LanguageModel } from "ai";

import { describeModelError, isAbort } from "../domain/model-error";
import type { ModelRef } from "../domain/model-role";

export type ModelTestOutcome = { ok: true; latencyMs: number } | { ok: false; error: string };

export const TEST_TIMEOUT_MS = 20_000;

export type ModelTesterDeps = {
  /** The model for a ref; throws if its provider is not registered. */
  modelFor(ref: ModelRef): LanguageModel;
  /** Sends the tiny prompt: no retries, a few output tokens. Rejects on any failure. */
  generate(model: LanguageModel, signal: AbortSignal): Promise<void>;
  now(): number;
  timeoutMs?: number;
};

/**
 * "Test" on the ops page: one tiny call straight to the chosen provider:model, so a mistyped model id fails here and
 * not in a user's answer. It uses no role and writes nothing: the role's last error is not touched.
 */
export function createModelTester(deps: ModelTesterDeps): (ref: ModelRef) => Promise<ModelTestOutcome> {
  const timeoutMs = deps.timeoutMs ?? TEST_TIMEOUT_MS;
  return async (ref) => {
    const started = deps.now();
    const signal = AbortSignal.timeout(timeoutMs);
    try {
      await deps.generate(deps.modelFor(ref), signal);
      return { ok: true, latencyMs: deps.now() - started };
    } catch (error) {
      if (isAbort(error, signal)) return { ok: false, error: `No answer within ${Math.round(timeoutMs / 1000)} s.` };
      return { ok: false, error: describeModelError(error, ref) };
    }
  };
}
