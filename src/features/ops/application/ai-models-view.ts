import { PROVIDER_ENV_VARS, PROVIDER_IDS, type ProviderId } from "@/features/agent/domain/ai-config";
import { MODEL_ROLES, ROLE_ENV_VARS, toRegistryId, type ModelRole } from "@/features/agent/domain/model-role";
import { resolveRole, type ModelSettingsRow, type ModelSource } from "@/features/agent/domain/model-settings";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { agoText } from "@/features/watch/domain/ago";

/** What the "AI models" section shows, as plain strings: no key, URL or env value is ever in it (only variable names). */

export const ROLE_LABELS: Record<ModelRole, { title: string; use: string }> = {
  agent: { title: "Agent", use: "Thresh's chat and onboarding answers" },
  fast: { title: "Fast", use: "Quick reads: rule text and alert wording" },
};

export type AiModelRoleView = {
  role: ModelRole;
  title: string;
  use: string;
  envVar: string;
  /** "openrouter:deepseek/…", or null when the role cannot be resolved (broken). */
  inUse: string | null;
  source: ModelSource | null;
  /** What the form starts with: the model in use, or blank when the role is broken. */
  provider: string;
  model: string;
  changedBy: string | null;
  changedAgo: string | null;
  /** An override whose provider is no longer set up: ignored, the role follows .env. */
  staleOverride: string | null;
  lastError: { text: string; ago: string } | null;
  /** Words for a role that cannot be used at all (a malformed or unregistered .env value). */
  broken: string | null;
};

export type AiProviderView = { id: ProviderId; registered: boolean; needs: readonly string[] };
export type AiModelsView = { roles: AiModelRoleView[]; providers: AiProviderView[] };

export type AiModelsInput = {
  rows: readonly ModelSettingsRow[];
  /** Raw AI_MODEL_* value of a role, or undefined. */
  envValue(role: ModelRole): string | undefined;
  registered: readonly string[];
  nowMs: number;
};

export function aiModelsView({ rows, envValue, registered, nowMs }: AiModelsInput): AiModelsView {
  const roles = MODEL_ROLES.map((role): AiModelRoleView => {
    const row = rows.find((r) => r.role === role) ?? null;
    const base = {
      role,
      ...ROLE_LABELS[role],
      envVar: ROLE_ENV_VARS[role],
      changedBy: row?.updatedBy ? shortenAddress(row.updatedBy) : null,
      changedAgo: row?.updatedBy ? agoText(row.updatedAt.getTime(), nowMs) : null,
      lastError: row?.lastError && row.lastErrorAt ? { text: row.lastError, ago: agoText(row.lastErrorAt.getTime(), nowMs) } : null,
    };
    try {
      const { ref, source, staleOverride } = resolveRole({ role, row, envValue: envValue(role), registered });
      return {
        ...base,
        inUse: toRegistryId(ref),
        source,
        provider: ref.providerId,
        model: ref.modelId,
        staleOverride: staleOverride ? toRegistryId(staleOverride) : null,
        broken: registered.includes(ref.providerId) ? null : `${ROLE_ENV_VARS[role]} points at "${ref.providerId}", which is not set up.`,
      };
    } catch (error) {
      // parseModelRef names the variable, never the value.
      return { ...base, inUse: null, source: null, provider: "", model: "", staleOverride: null, broken: error instanceof Error ? error.message : "This role cannot be resolved." };
    }
  });
  const providers = PROVIDER_IDS.map((id): AiProviderView => ({ id, registered: registered.includes(id), needs: PROVIDER_ENV_VARS[id] }));
  return { roles, providers };
}
