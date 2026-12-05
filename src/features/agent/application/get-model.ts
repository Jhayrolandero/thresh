import type { LanguageModel } from "ai";

import {
  PROVIDER_ENV_VARS,
  PROVIDER_IDS,
  type AiConfig,
  type ProviderId,
} from "../domain/ai-config";
import {
  FALLBACK_ENV_VARS,
  ROLE_ENV_VARS,
  toRegistryId,
  type ModelRef,
  type ModelRole,
} from "../domain/model-role";
import { readAiEnv } from "../data/ai-env";
import { withFallback, type FallbackLog } from "../data/fallback-model";
import { buildProviderRegistry } from "../data/provider-registry";

export type ModelResolver = (role: ModelRole) => LanguageModel;

/**
 * Builds a resolver from a validated config. Pure wiring: easy to test with a
 * fake config. `log` receives the one-line fallback notices.
 */
export function createModelResolver(config: AiConfig, log?: FallbackLog): ModelResolver {
  const registry = buildProviderRegistry(config.providers);

  const lookup = (ref: ModelRef, envVar: string) => {
    const known = PROVIDER_IDS.includes(ref.providerId as ProviderId);
    const registered = known && ref.providerId in config.providers;

    if (!registered) {
      const needs = known
        ? `set ${PROVIDER_ENV_VARS[ref.providerId as ProviderId].join(" and ")}`
        : `use one of: ${PROVIDER_IDS.join(", ")}`;
      throw new Error(
        `${envVar} points at provider "${ref.providerId}", which is not registered (${needs}).`,
      );
    }
    return registry.languageModel(
      toRegistryId(ref) as Parameters<typeof registry.languageModel>[0],
    );
  };

  return (role) => {
    const ref = config.roles[role];
    const primary = lookup(ref, ROLE_ENV_VARS[role]);

    const fallbackRef = config.fallbacks[role];
    // A fallback identical to the primary would only repeat the failing call.
    if (!fallbackRef || toRegistryId(fallbackRef) === toRegistryId(ref)) return primary;

    return withFallback({
      primary,
      fallback: lookup(fallbackRef, FALLBACK_ENV_VARS[role]),
      primaryId: ref.providerId,
      fallbackId: fallbackRef.providerId,
      log,
    });
  };
}

let defaultResolver: ModelResolver | undefined;

/**
 * The only thing agent code calls: a role in, a model out. Reads env on first
 * use (not at import), so `next build` works without AI env set.
 */
export function getModel(role: ModelRole): LanguageModel {
  defaultResolver ??= createModelResolver(readAiEnv());
  return defaultResolver(role);
}
