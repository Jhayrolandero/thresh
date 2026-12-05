/**
 * The ops switch for model roles: which provider:model a role uses, from where, and what to suggest in the
 * picker. Pure: no env access, no database, no SDK imports.
 */
import { PROVIDER_IDS, type ProviderId } from "./ai-config";
import { DEFAULT_ROLE_MODELS, ROLE_ENV_VARS, parseModelRef, type ModelRef, type ModelRole } from "./model-role";

/** Where the model in use comes from, strongest first: the ops switch, the .env value, the built-in default. */
export type ModelSource = "ops" | "env" | "default";

/** One row of ai_model_settings. provider and model are both null when no override is set. */
export type ModelSettingsRow = {
  role: ModelRole;
  provider: string | null;
  model: string | null;
  updatedBy: string | null;
  updatedAt: Date;
  lastError: string | null;
  lastErrorAt: Date | null;
};

export type RoleResolution = {
  ref: ModelRef;
  source: ModelSource;
  /** An ops override whose provider is no longer registered: it is not used, and the ops page says so. */
  staleOverride: ModelRef | null;
};

export type ResolveRoleInput = {
  role: ModelRole;
  row: Pick<ModelSettingsRow, "provider" | "model"> | null;
  /** The raw AI_MODEL_* value, or undefined when it is not set. */
  envValue: string | undefined;
  /** Provider ids whose env is set. */
  registered: readonly string[];
};

/**
 * Config precedence for one role: an ops override whose provider is registered, else the .env value, else
 * the default. This is not a runtime fallback: the answer is one provider:model and a call that fails stays failed.
 * Throws (naming the env var) only when it has to read a malformed .env value.
 */
export function resolveRole({ role, row, envValue, registered }: ResolveRoleInput): RoleResolution {
  const override: ModelRef | null = row?.provider && row.model ? { providerId: row.provider, modelId: row.model } : null;
  if (override && registered.includes(override.providerId)) return { ref: override, source: "ops", staleOverride: null };

  const fromEnv = envValue?.trim();
  const ref = parseModelRef(fromEnv || DEFAULT_ROLE_MODELS[role], ROLE_ENV_VARS[role]);
  return { ref, source: fromEnv ? "env" : "default", staleOverride: override };
}

/** What a model id may look like: letters, digits and . _ : / @ + - (openrouter ids have slashes). */
export const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$/;
export const MAX_MODEL_ID_LENGTH = 120;

/**
 * A short curated list per provider for the model input (the input still takes any id). It holds the
 * defaults the app ships with and the model ids we have used; edit it as models change.
 */
export const MODEL_SUGGESTIONS: Record<ProviderId, readonly string[]> = {
  proxy: ["gpt-6.1-sol", "gpt-6-luna"],
  openai: ["gpt-6"],
  anthropic: ["claude-sonnet-5-5"],
  openrouter: ["deepseek/deepseek-v4.1-flash-1017"],
};

/** An "AI models" provider id that the app knows (the select offers exactly these). */
export const isProviderId = (value: string): value is ProviderId => (PROVIDER_IDS as readonly string[]).includes(value);
