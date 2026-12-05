import { describe, expect, it } from "vitest";

import { aiModelsView } from "@/features/ops/application/ai-models-view";
import type { ModelSettingsRow } from "@/features/agent/domain/model-settings";

const NOW = Date.UTC(2026, 11, 5, 12);
const MAYA = "H4kPmaya111111111111111111111111111111v9Xe";
const row = (over: Partial<ModelSettingsRow>): ModelSettingsRow => ({
  role: "agent",
  provider: "openrouter",
  model: "deepseek/deepseek-v4.1-flash-1017",
  updatedBy: MAYA,
  updatedAt: new Date(NOW - 4 * 60_000),
  lastError: null,
  lastErrorAt: null,
  ...over,
});
const view = (rows: ModelSettingsRow[], env: Record<string, string> = {}, registered = ["proxy", "openrouter"]) =>
  aiModelsView({ rows, envValue: (role) => env[role === "agent" ? "AI_MODEL_AGENT" : "AI_MODEL_FAST"], registered, nowMs: NOW });

describe("aiModelsView", () => {
  it("shows the model in use, where it comes from, and who changed it", () => {
    const { roles } = view([row({})], { AI_MODEL_FAST: "proxy:gpt-6" });
    expect(roles[0]).toMatchObject({ role: "agent", inUse: "openrouter:deepseek/deepseek-v4.1-flash-1017", source: "ops", changedBy: "H4kP…v9Xe", changedAgo: "4 min ago", broken: null });
    expect(roles[1]).toMatchObject({ role: "fast", inUse: "proxy:gpt-6", source: "env", changedBy: null });
  });

  it("shows the default when nothing is set", () => {
    expect(view([]).roles.map((r) => [r.inUse, r.source])).toEqual([["proxy:gpt-6.1-sol", "default"], ["proxy:gpt-6-luna", "default"]]);
  });

  it("surfaces an override whose provider is gone, and what the role uses instead", () => {
    const { roles } = view([row({})], { AI_MODEL_AGENT: "proxy:gpt-6" }, ["proxy"]);
    expect(roles[0]).toMatchObject({ inUse: "proxy:gpt-6", source: "env", staleOverride: "openrouter:deepseek/deepseek-v4.1-flash-1017" });
  });

  it("flags a role whose provider is not set up, and one with a malformed .env value, by variable name only", () => {
    const { roles } = view([], { AI_MODEL_AGENT: "openai:gpt-6", AI_MODEL_FAST: "super-secret-value" });
    expect(roles[0].broken).toMatch(/AI_MODEL_AGENT.*"openai"/);
    expect(roles[1]).toMatchObject({ inUse: null, source: null });
    expect(roles[1].broken).toMatch(/AI_MODEL_FAST is malformed/);
    expect(JSON.stringify(roles[1])).not.toContain("super-secret-value");
  });

  it("shows the last error with its age, and lists providers with the env vars the unregistered ones need", () => {
    const data = view([row({ lastError: "openrouter:x: HTTP 429 usage_limit_reached", lastErrorAt: new Date(NOW - 60_000) })]);
    expect(data.roles[0].lastError).toEqual({ text: "openrouter:x: HTTP 429 usage_limit_reached", ago: "1 min ago" });
    expect(data.providers.find((p) => p.id === "openai")).toEqual({ id: "openai", registered: false, needs: ["OPENAI_API_KEY"] });
    expect(data.providers.find((p) => p.id === "proxy")?.registered).toBe(true);
  });
});
