import "server-only";

import { revalidatePath } from "next/cache";

import { generateText } from "ai";

import { createModelForRef } from "@/features/agent/application/get-model";
import { modelSettingsCache, modelSettingsRepository } from "@/features/agent/application/server-model-settings";
import { createModelTester } from "@/features/agent/application/test-model";
import { readRegisteredProviders } from "@/features/agent/data/ai-env";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { runServerWatchTick } from "@/features/watch/application/server-watch";
import { AlertRepository } from "@/features/watch/data/alert-repository";
import { WatchStateRepository } from "@/features/watch/data/watch-state-repository";

import { OpsRepository } from "../data/ops-repository";
import { createAdminActions } from "./admin-actions";
import { requireAdmin } from "./server-admin";
import { recordAfterResponse } from "./server-activity";

/** The operator page's reads, on the real database. */
export const opsRepository = () => new OpsRepository(createServerDb());

/**
 * The admin page's buttons, bound to the real services. Nothing is built until a button needs it, so
 * the operator check always runs first (before anything that reads the environment).
 */
export function serverAdminActions() {
  return createAdminActions({
    requireAdmin,
    runTick: (only) => runServerWatchTick(undefined, only),
    leaseOf: (treasuryId) => opsRepository().leaseOf(treasuryId),
    clearStaleLease: (treasuryId, now) => new WatchStateRepository(createServerDb()).clearStaleLease(treasuryId, now),
    retryCandidate: (alertId) => opsRepository().retryCandidate(alertId),
    setStatus: (alertId, status) => new AlertRepository(createServerDb()).setStatus(alertId, status),
    now: Date.now,
    revalidate: () => revalidatePath("/admin"),
    registeredProviders: () => Object.keys(readRegisteredProviders()),
    saveAiModel: (role, ref, by, now) => modelSettingsRepository().save(role, ref.providerId, ref.modelId, by, now),
    resetAiModel: (role, by, now) => modelSettingsRepository().reset(role, by, now),
    testAiModel: (ref) =>
      createModelTester({
        modelFor: createModelForRef(readRegisteredProviders()),
        generate: async (model, abortSignal) => {
          await generateText({ model, prompt: "Reply with the single word: ok", maxOutputTokens: 16, maxRetries: 0, abortSignal });
        },
        now: Date.now,
      })(ref),
    invalidateAiModels: () => modelSettingsCache.invalidate(),
    record: recordAfterResponse,
  });
}
