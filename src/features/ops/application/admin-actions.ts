import { z } from "zod";

import { PROVIDER_ENV_VARS, PROVIDER_IDS, type ProviderId } from "@/features/agent/domain/ai-config";
import { MODEL_ROLES, toRegistryId, type ModelRef, type ModelRole } from "@/features/agent/domain/model-role";
import { MAX_MODEL_ID_LENGTH, MODEL_ID_PATTERN } from "@/features/agent/domain/model-settings";
import type { ModelTestOutcome } from "@/features/agent/application/test-model";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";
import type { TickFilter, TickSummary } from "@/features/watch/application/run-watch-tick";
import type { TelegramStatus } from "@/features/watch/domain/alert";

import { canClearLease } from "../domain/lease";
import { canRetryPost } from "../domain/post-retry";
import { tickSummaryText } from "../domain/tick-summary";
import type { ScheduleActivity } from "./record-activity";

export type AdminActionResult = { ok: true; message: string } | { ok: false; error: string };

export type AdminActionDeps = {
  /** The operator check (throws Next's notFound for anyone else): always the first thing an action does. */
  requireAdmin(): Promise<{ wallet: string }>;
  /** One watch tick on the real services; only limits it to one treasury. */
  runTick(only?: TickFilter): Promise<TickSummary>;
  /** The lease row of a treasury, or null when there is none. */
  leaseOf(treasuryId: string): Promise<{ leaseUntil: Date | null } | null>;
  /** One conditional write that clears the lease only if it has run out; whether it did. */
  clearStaleLease(treasuryId: string, now: Date): Promise<boolean>;
  retryCandidate(alertId: string): Promise<{ status: TelegramStatus; createdAt: Date; linked: boolean } | null>;
  setStatus(alertId: string, status: TelegramStatus): Promise<void>;
  now(): number;
  /** Refreshes the admin page's data. */
  revalidate(): void;
  /** Provider ids whose env is set. */
  // The web process's view: the Telegram bot and the watch loop need the provider's key in their own env too.
  registeredProviders(): readonly string[];
  saveAiModel(role: ModelRole, ref: ModelRef, by: string, now: Date): Promise<void>;
  resetAiModel(role: ModelRole, by: string, now: Date): Promise<void>;
  /** One tiny call to the chosen model; it never throws and touches no role. */
  testAiModel(ref: ModelRef): Promise<ModelTestOutcome>;
  /** Drops this process's cached model settings, so the change shows here at once. */
  invalidateAiModels(): void;
  /** The audit entry: scheduled, never awaited. */
  record: ScheduleActivity;
};

const checkNowInput = z.object({ address: z.string().refine(isSolanaAddress), network: z.enum(SOLANA_NETWORKS) }).optional();
const leaseInput = z.object({ treasuryId: z.uuid() });
const retryInput = z.object({ alertId: z.uuid() });

const modelRefInput = z.object({
  provider: z.enum(PROVIDER_IDS),
  model: z.string().trim().min(1).max(MAX_MODEL_ID_LENGTH).regex(MODEL_ID_PATTERN),
});
const saveModelInput = modelRefInput.extend({ role: z.enum(MODEL_ROLES) });
const resetModelInput = z.object({ role: z.enum(MODEL_ROLES) });

const INVALID = "That request is not valid.";
const notSetUp = (provider: ProviderId) => `${provider} is not set up: set ${PROVIDER_ENV_VARS[provider].join(" and ")} first.`;
// Driver and RPC errors can carry hosts or keys: only fixed words are shown.
const FAILED = "That didn't work. Try again in a moment.";

/**
 * The admin page's buttons. Each calls requireAdmin() before anything else, outside any try: a
 * non-admin ends in a 404 and nothing below it runs (the existing actions' catch-all would swallow that).
 */
export function createAdminActions(deps: AdminActionDeps) {
  return {
    /** "Check now": one tick of the watch loop now, for every treasury or only the one given. */
    async checkNow(raw: unknown): Promise<AdminActionResult> {
      await deps.requireAdmin();
      const parsed = checkNowInput.safeParse(raw ?? undefined);
      if (!parsed.success) return { ok: false, error: INVALID };
      let summary: TickSummary;
      try {
        summary = await deps.runTick(parsed.data);
      } catch {
        return { ok: false, error: "The check couldn't run. Try again in a moment." };
      }
      deps.revalidate();
      return { ok: true, message: tickSummaryText(summary) };
    },

    /** "Clear lease": only a lease whose time has run out (a tick that died), never one a live tick holds. */
    async clearLease(raw: unknown): Promise<AdminActionResult> {
      await deps.requireAdmin();
      const parsed = leaseInput.safeParse(raw);
      if (!parsed.success) return { ok: false, error: INVALID };
      const now = deps.now();
      try {
        const lease = await deps.leaseOf(parsed.data.treasuryId);
        if (!lease || !canClearLease(lease.leaseUntil, now)) return { ok: false, error: "That lease is not stuck, so it was left alone." };
        // The check above is for the message; the write below is conditional too, so a tick that takes the lease in between keeps it.
        if (!(await deps.clearStaleLease(parsed.data.treasuryId, new Date(now)))) return { ok: false, error: "That lease is not stuck, so it was left alone." };
      } catch {
        return { ok: false, error: FAILED };
      }
      deps.revalidate();
      return { ok: true, message: "Lease cleared." };
    },

    /** "Retry": a post that gave up (failed_3), whose treasury still has a group and which is still inside the posting window, goes back to pending. */
    async retryPost(raw: unknown): Promise<AdminActionResult> {
      await deps.requireAdmin();
      const parsed = retryInput.safeParse(raw);
      if (!parsed.success) return { ok: false, error: INVALID };
      try {
        const candidate = await deps.retryCandidate(parsed.data.alertId);
        if (!candidate) return { ok: false, error: "That alert no longer exists." };
        if (!canRetryPost({ status: candidate.status, createdAtMs: candidate.createdAt.getTime(), linked: candidate.linked }, deps.now())) {
          return { ok: false, error: "That post can't be retried: it hasn't given up, its treasury has no group, or it is older than a day." };
        }
        await deps.setStatus(parsed.data.alertId, "pending");
      } catch {
        return { ok: false, error: FAILED };
      }
      deps.revalidate();
      return { ok: true, message: "Queued: the next check will try it again." };
    },

    /** "Save" on an AI model role: this provider:model is used from now on (every process picks it up within 30 s). */
    async saveAiModel(raw: unknown): Promise<AdminActionResult> {
      const admin = await deps.requireAdmin();
      const parsed = saveModelInput.safeParse(raw);
      if (!parsed.success) return { ok: false, error: "Pick a provider and give a model id (letters, digits and . _ : / @ + -)." };
      const { role, provider, model } = parsed.data;
      if (!deps.registeredProviders().includes(provider)) return { ok: false, error: notSetUp(provider) };
      try {
        await deps.saveAiModel(role, { providerId: provider, modelId: model }, admin.wallet, new Date(deps.now()));
      } catch {
        return { ok: false, error: FAILED };
      }
      deps.invalidateAiModels();
      deps.record({ action: "ai_model_set", wallet: admin.wallet, detail: `${role} → ${toRegistryId({ providerId: provider, modelId: model })}` });
      deps.revalidate();
      return { ok: true, message: `Saved: ${role} uses ${provider}:${model} from now on.` };
    },

    /** "Reset to .env": drops the override, so the role follows its AI_MODEL_* variable (or the default). */
    async resetAiModel(raw: unknown): Promise<AdminActionResult> {
      const admin = await deps.requireAdmin();
      const parsed = resetModelInput.safeParse(raw);
      if (!parsed.success) return { ok: false, error: INVALID };
      try {
        await deps.resetAiModel(parsed.data.role, admin.wallet, new Date(deps.now()));
      } catch {
        return { ok: false, error: FAILED };
      }
      deps.invalidateAiModels();
      deps.record({ action: "ai_model_reset", wallet: admin.wallet, detail: parsed.data.role });
      deps.revalidate();
      return { ok: true, message: "Reset: this role follows .env again." };
    },

    /** "Test": one tiny call to the chosen provider:model, before saving. Changes nothing. */
    async testAiModel(raw: unknown): Promise<AdminActionResult> {
      await deps.requireAdmin();
      const parsed = modelRefInput.safeParse(raw);
      if (!parsed.success) return { ok: false, error: "Pick a provider and give a model id (letters, digits and . _ : / @ + -)." };
      const { provider, model } = parsed.data;
      if (!deps.registeredProviders().includes(provider)) return { ok: false, error: notSetUp(provider) };
      const outcome = await deps.testAiModel({ providerId: provider, modelId: model });
      return outcome.ok ? { ok: true, message: `OK: ${provider}:${model} answered in ${outcome.latencyMs} ms.` } : { ok: false, error: outcome.error };
    },
  };
}
