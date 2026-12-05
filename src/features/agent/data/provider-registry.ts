import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import { createProviderRegistry } from "ai";

import type {
  ProviderId,
  ProviderSettings,
  RegisteredProviders,
} from "../domain/ai-config";

type ProviderFactories = {
  [K in ProviderId]: (settings: ProviderSettings[K]) => unknown;
};

/** One factory per provider id: adding a provider means adding an entry here. */
const FACTORIES = {
  proxy: (settings) =>
    createOpenAICompatible({ name: "cliproxyapi", ...settings }),
  openai: (settings) => createOpenAI(settings),
  anthropic: (settings) => createAnthropic(settings),
  openrouter: (settings) => createOpenRouter(settings),
} satisfies ProviderFactories;

/**
 * Builds the AI SDK registry from validated settings. Only providers present
 * in `providers` are registered. No env access: the config is passed in.
 */
export function buildProviderRegistry(providers: RegisteredProviders) {
  const instances = Object.fromEntries(
    (Object.keys(providers) as ProviderId[]).map((id) => [
      id,
      // Each entry's settings type matches its factory; the loop loses that link.
      (FACTORIES[id] as (settings: unknown) => unknown)(providers[id]),
    ]),
  );
  return createProviderRegistry(
    instances as Parameters<typeof createProviderRegistry>[0],
  );
}
