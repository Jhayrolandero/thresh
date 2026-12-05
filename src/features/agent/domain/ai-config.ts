/**
 * Shapes shared by the env reader (data/ai-env) and the registry builder
 * (data/provider-registry). Pure types and constants: no env access here.
 */
import type { ModelRef, ModelRole } from "./model-role";

/** Ids a model string may start with ("proxy:gpt-6-luna" -> "proxy"). */
export const PROVIDER_IDS = ["proxy", "openai", "anthropic", "openrouter"] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** Which env vars switch each provider on. Used in error messages and the env reader. */
export const PROVIDER_ENV_VARS: Record<ProviderId, readonly string[]> = {
  proxy: ["AI_PROXY_BASE_URL", "AI_PROXY_API_KEY"],
  openai: ["OPENAI_API_KEY"],
  anthropic: ["ANTHROPIC_API_KEY"],
  openrouter: ["OPENROUTER_API_KEY"],
};

export type ProviderSettings = {
  proxy: { baseURL: string; apiKey: string };
  openai: { apiKey: string };
  anthropic: { apiKey: string };
  openrouter: { apiKey: string };
};

/** A provider appears here only if its env is set. */
export type RegisteredProviders = Partial<ProviderSettings>;

export type AiConfig = {
  providers: RegisteredProviders;
  roles: Record<ModelRole, ModelRef>;
  /** Per role, tried only when the primary fails in a way fallback-policy accepts. */
  fallbacks: Partial<Record<ModelRole, ModelRef>>;
};
