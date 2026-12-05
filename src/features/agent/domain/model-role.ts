/**
 * Roles are what app code asks for; "provider:model" strings (the AI SDK
 * registry format) are what env holds. Pure: no env access, no SDK imports.
 */

export const MODEL_ROLES = ["agent", "fast"] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];

export const ROLE_ENV_VARS: Record<ModelRole, string> = {
  agent: "AI_MODEL_AGENT",
  fast: "AI_MODEL_FAST",
};

export const DEFAULT_ROLE_MODELS: Record<ModelRole, string> = {
  agent: "proxy:gpt-6.1-sol",
  fast: "proxy:gpt-6-luna",
};

/**
 * The model a role falls back to when its primary hits a usage limit or is
 * unreachable. Same "provider:model" format as the primary. Used only when that
 * provider is registered (the default needs OPENROUTER_API_KEY).
 */
export const FALLBACK_ENV_VARS: Record<ModelRole, string> = {
  agent: "AI_FALLBACK_AGENT",
  fast: "AI_FALLBACK_FAST",
};

export const DEFAULT_FALLBACK_MODELS: Record<ModelRole, string> = {
  agent: "openrouter:deepseek/deepseek-v4.1-flash-1017",
  fast: "openrouter:deepseek/deepseek-v4.1-flash-1017",
};

export type ModelRef = { providerId: string; modelId: string };

/**
 * Splits "provider:model" on the FIRST colon, so model ids may contain colons
 * (e.g. "proxy:llama3:8b"). The error names the env var, never the raw value.
 */
export function parseModelRef(value: string, envVar: string): ModelRef {
  const separator = value.indexOf(":");
  const providerId = separator > 0 ? value.slice(0, separator).trim() : "";
  const modelId = separator > 0 ? value.slice(separator + 1).trim() : "";
  if (!providerId || !modelId) {
    throw new Error(
      `${envVar} is malformed${providerId ? ` (provider "${providerId}" has no model)` : ""}: expected "provider:model" (for example "proxy:gpt-6-luna").`,
    );
  }
  return { providerId, modelId };
}

export function toRegistryId(ref: ModelRef): string {
  return `${ref.providerId}:${ref.modelId}`;
}
