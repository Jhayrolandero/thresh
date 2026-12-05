import type { LanguageModel } from "ai";

import {
  PROVIDER_ENV_VARS,
  PROVIDER_IDS,
  type AiConfig,
  type ProviderId,
  type RegisteredProviders,
} from "../domain/ai-config";
import {
  ROLE_ENV_VARS,
  toRegistryId,
  type ModelRef,
  type ModelRole,
} from "../domain/model-role";
import { resolveRole } from "../domain/model-settings";
import { readRegisteredProviders, readRoleEnvValue } from "../data/ai-env";
import { buildProviderRegistry } from "../data/provider-registry";
import type { ModelSettingsCache } from "./model-settings-cache";
import { modelHealth, modelSettingsCache } from "./server-model-settings";
import { createSwitchableModel, type LanguageModelV4, type ResolveTarget } from "./switchable-model";

export type ModelResolver = (role: ModelRole) => LanguageModel;

/** Throws, naming the env var and what to set, when the provider of a .env/default model is not registered. */
function assertRegistered(providers: RegisteredProviders, ref: ModelRef, envVar: string): void {
  const known = PROVIDER_IDS.includes(ref.providerId as ProviderId);
  if (known && ref.providerId in providers) return;
  const needs = known
    ? `set ${PROVIDER_ENV_VARS[ref.providerId as ProviderId].join(" and ")}`
    : `use one of: ${PROVIDER_IDS.join(", ")}`;
  throw new Error(
    `${envVar} points at provider "${ref.providerId}", which is not registered (${needs}).`,
  );
}

type Registry = ReturnType<typeof buildProviderRegistry>;
const fromRegistry = (registry: Registry, ref: ModelRef) =>
  registry.languageModel(toRegistryId(ref) as Parameters<Registry["languageModel"]>[0]);

/** Builds a resolver from a validated config (env only, no ops override). Pure wiring: easy to test with a fake config. */
export function createModelResolver(config: AiConfig): ModelResolver {
  const registry = buildProviderRegistry(config.providers);

  return (role) => {
    const ref = config.roles[role];
    assertRegistered(config.providers, ref, ROLE_ENV_VARS[role]);
    return fromRegistry(registry, ref);
  };
}

/** A model for any registered provider:model, for the ops Test button (no role, no override). */
export function createModelForRef(providers: RegisteredProviders): (ref: ModelRef) => LanguageModel {
  const registry = buildProviderRegistry(providers);
  return (ref) => {
    assertRegistered(providers, ref, "the chosen provider");
    return fromRegistry(registry, ref);
  };
}

export type TargetDeps = {
  providers: RegisteredProviders;
  /** The raw AI_MODEL_* value of a role, or undefined. */
  envValue(role: ModelRole): string | undefined;
  cache: ModelSettingsCache;
};

/**
 * Where a role points at the moment of a call: the ops override if its provider is registered, else .env, else
 * the default (see resolveRole). Exactly one model; there is no second choice if it fails.
 */
export function createTargetResolver({ providers, envValue, cache }: TargetDeps): ResolveTarget {
  const registry = buildProviderRegistry(providers);
  const models = new Map<string, LanguageModelV4>();

  return async (role) => {
    const row = await cache.row(role);
    const { ref, source } = resolveRole({ role, row, envValue: envValue(role), registered: Object.keys(providers) });
    if (source !== "ops") assertRegistered(providers, ref, ROLE_ENV_VARS[role]);
    const id = toRegistryId(ref);
    let model = models.get(id);
    if (!model) {
      model = fromRegistry(registry, ref) as LanguageModelV4;
      models.set(id, model);
    }
    return { model, ref };
  };
}

const switchable: Partial<Record<ModelRole, LanguageModel>> = {};
let defaultTarget: ResolveTarget | undefined;

const resolveDefaultTarget: ResolveTarget = (role) => {
  defaultTarget ??= createTargetResolver({
    providers: readRegisteredProviders(),
    envValue: (r) => readRoleEnvValue(r),
    cache: modelSettingsCache,
  });
  return defaultTarget(role);
};

/**
 * The only thing agent code calls: a role in, a model out. The model picks its provider:model at call time
 * (ops override > .env > default, refreshed every 30 s), so the switch on /admin needs no restart. Env is read
 * on the first call, not at import, so `next build` works without AI env set.
 */
export function getModel(role: ModelRole): LanguageModel {
  switchable[role] ??= createSwitchableModel(role, resolveDefaultTarget, modelHealth);
  return switchable[role];
}
