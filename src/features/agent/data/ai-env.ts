import "server-only";

import {
  PROVIDER_ENV_VARS,
  type AiConfig,
  type RegisteredProviders,
} from "../domain/ai-config";
import {
  DEFAULT_FALLBACK_MODELS,
  DEFAULT_ROLE_MODELS,
  FALLBACK_ENV_VARS,
  MODEL_ROLES,
  ROLE_ENV_VARS,
  parseModelRef,
  type ModelRole,
} from "../domain/model-role";

type Env = Record<string, string | undefined>;

/** Empty or whitespace-only counts as unset (.env.example ships empty keys). */
function read(env: Env, name: string): string | undefined {
  const value = env[name]?.trim();
  return value ? value : undefined;
}

function readProviders(env: Env): RegisteredProviders {
  const providers: RegisteredProviders = {};

  const [baseUrlVar, proxyKeyVar] = PROVIDER_ENV_VARS.proxy;
  const proxyBaseURL = read(env, baseUrlVar);
  const proxyKey = read(env, proxyKeyVar);
  // The proxy needs both; a URL alone (as in .env.example) leaves it unregistered.
  if (proxyBaseURL && proxyKey) {
    providers.proxy = { baseURL: proxyBaseURL, apiKey: proxyKey };
  }

  const openaiKey = read(env, PROVIDER_ENV_VARS.openai[0]);
  if (openaiKey) providers.openai = { apiKey: openaiKey };

  const anthropicKey = read(env, PROVIDER_ENV_VARS.anthropic[0]);
  if (anthropicKey) providers.anthropic = { apiKey: anthropicKey };

  const openrouterKey = read(env, PROVIDER_ENV_VARS.openrouter[0]);
  if (openrouterKey) providers.openrouter = { apiKey: openrouterKey };

  return providers;
}

function readRoles(env: Env): AiConfig["roles"] {
  const entries = MODEL_ROLES.map((role: ModelRole) => {
    const envVar = ROLE_ENV_VARS[role];
    const value = read(env, envVar) ?? DEFAULT_ROLE_MODELS[role];
    return [role, parseModelRef(value, envVar)] as const;
  });
  return Object.fromEntries(entries) as AiConfig["roles"];
}

/**
 * An explicit AI_FALLBACK_* always counts (the resolver then insists its provider
 * is registered). The default counts only when OpenRouter is registered, so with
 * no OpenRouter key behaviour is exactly as before.
 */
function readFallbacks(env: Env, providers: RegisteredProviders): AiConfig["fallbacks"] {
  const entries = MODEL_ROLES.flatMap((role: ModelRole) => {
    const envVar = FALLBACK_ENV_VARS[role];
    const explicit = read(env, envVar);
    if (!explicit && !providers.openrouter) return [];
    return [[role, parseModelRef(explicit ?? DEFAULT_FALLBACK_MODELS[role], envVar)] as const];
  });
  return Object.fromEntries(entries) as AiConfig["fallbacks"];
}

/** Reads and validates AI env. Pass a fake env in tests; defaults to process.env. */
export function readAiEnv(env: Env = process.env): AiConfig {
  const providers = readProviders(env);
  return { providers, roles: readRoles(env), fallbacks: readFallbacks(env, providers) };
}
