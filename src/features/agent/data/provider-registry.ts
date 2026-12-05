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
  // The AI SDK treats a provider object that does not say "v4" as a v2 one and wraps its (v4) models in a v2-to-v3
  // adapter that re-wraps the finish reason, so "tool-calls" is never seen and the SDK never runs a tool call.
  // @openrouter/ai-sdk-provider 3.1.0 builds v4 models but leaves its provider object unmarked.
  openrouter: (settings) => Object.assign(createOpenRouter(settings), { specificationVersion: "v4" as const }),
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
