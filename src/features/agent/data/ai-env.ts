import "server-only";

import {
  PROVIDER_ENV_VARS,
  type AiConfig,
  type RegisteredProviders,
} from "../domain/ai-config";
import {
  DEFAULT_ROLE_MODELS,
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

/** Which providers have their env set (the ones a role can point at). */
export function readRegisteredProviders(env: Env = process.env): RegisteredProviders {
  return readProviders(env);
}

/** The raw AI_MODEL_* value of a role, or undefined when it is unset or blank (so the default applies). */
export function readRoleEnvValue(role: ModelRole, env: Env = process.env): string | undefined {
  return read(env, ROLE_ENV_VARS[role]);
}

/** Reads and validates AI env. Pass a fake env in tests; defaults to process.env. */
export function readAiEnv(env: Env = process.env): AiConfig {
  return { providers: readProviders(env), roles: readRoles(env) };
}
