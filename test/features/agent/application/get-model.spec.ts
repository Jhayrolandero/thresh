import { describe, expect, it } from "vitest";

import { readAiEnv } from "@/features/agent/data/ai-env";
import { createModelResolver, createTargetResolver } from "@/features/agent/application/get-model";
import { createModelSettingsCache } from "@/features/agent/application/model-settings-cache";
import type { ModelSettingsRow } from "@/features/agent/domain/model-settings";

const FAKE_KEY = "sk-fake-secret-do-not-leak";
const FAKE_URL = "http://secret-proxy.test/v1";

describe("createModelResolver", () => {
  it("resolves roles to the provider and model named in env (no network)", () => {
    const resolve = createModelResolver(
      readAiEnv({
        AI_PROXY_BASE_URL: FAKE_URL,
        AI_PROXY_API_KEY: FAKE_KEY,
        OPENAI_API_KEY: FAKE_KEY,
        AI_MODEL_AGENT: "openai:gpt-6",
      }),
    );

    const fast = resolve("fast");
    const agent = resolve("agent");
    expect(fast).toMatchObject({ modelId: "gpt-6-luna" });
    expect(String((fast as { provider: string }).provider)).toContain("cliproxyapi");
    expect(agent).toMatchObject({ modelId: "gpt-6" });
    expect(String((agent as { provider: string }).provider)).toContain("openai");
  });

  it("throws naming the env var and provider id when the provider is not registered", () => {
    const resolve = createModelResolver(
      readAiEnv({ OPENAI_API_KEY: FAKE_KEY, AI_MODEL_AGENT: "anthropic:claude-x" }),
    );
    expect(() => resolve("agent")).toThrow(/AI_MODEL_AGENT.*"anthropic".*ANTHROPIC_API_KEY/);
  });

  it("throws for the default proxy role when the proxy env is missing", () => {
    const resolve = createModelResolver(readAiEnv({}));
    expect(() => resolve("fast")).toThrow(/AI_MODEL_FAST.*"proxy".*AI_PROXY_BASE_URL and AI_PROXY_API_KEY/);
  });

  it("resolves an openrouter model id that contains a slash (no network)", () => {
    const resolve = createModelResolver(
      readAiEnv({
        OPENROUTER_API_KEY: FAKE_KEY,
        AI_MODEL_FAST: "openrouter:deepseek/deepseek-v4.1-flash-1017",
      }),
    );
    expect(resolve("fast")).toMatchObject({ modelId: "deepseek/deepseek-v4.1-flash-1017" });
  });

  it("throws naming OPENROUTER_API_KEY when the openrouter key is missing", () => {
    const resolve = createModelResolver(
      readAiEnv({ AI_MODEL_FAST: "openrouter:deepseek/deepseek-v4.1-flash-1017" }),
    );
    expect(() => resolve("fast")).toThrow(/AI_MODEL_FAST.*"openrouter".*OPENROUTER_API_KEY/);
  });

  it("throws for an unknown provider id and lists the valid ones", () => {
    const resolve = createModelResolver(readAiEnv({ AI_MODEL_FAST: "mystery:m" }));
    expect(() => resolve("fast")).toThrow(/AI_MODEL_FAST.*"mystery".*proxy, openai, anthropic, openrouter/);
  });

  it("never puts key or URL values in error messages", () => {
    const attempts = [
      () => createModelResolver(readAiEnv({ AI_PROXY_BASE_URL: FAKE_URL, AI_PROXY_API_KEY: FAKE_KEY, AI_MODEL_FAST: "mystery:m" }))("fast"),
      () => createModelResolver(readAiEnv({ OPENAI_API_KEY: FAKE_KEY, AI_MODEL_AGENT: "anthropic:x" }))("agent"),
      () => readAiEnv({ OPENAI_API_KEY: FAKE_KEY, AI_MODEL_FAST: FAKE_KEY }),
    ];
    for (const attempt of attempts) {
      let message = "";
      try {
        attempt();
      } catch (error) {
        message = (error as Error).message;
      }
      expect(message).not.toBe("");
      expect(message).not.toContain(FAKE_KEY);
      expect(message).not.toContain(FAKE_URL);
    }
  });
});

describe("createTargetResolver (what a call uses right now)", () => {
  const providers = readAiEnv({ AI_PROXY_BASE_URL: FAKE_URL, AI_PROXY_API_KEY: FAKE_KEY, OPENROUTER_API_KEY: FAKE_KEY }).providers;
  const rowFor = (provider: string, model: string): ModelSettingsRow => ({ role: "agent", provider, model, updatedBy: "maya", updatedAt: new Date(0), lastError: null, lastErrorAt: null });
  const targetFor = (rows: ModelSettingsRow[], env: Record<string, string> = {}, registered = providers) =>
    createTargetResolver({ providers: registered, envValue: (role) => env[role === "agent" ? "AI_MODEL_AGENT" : "AI_MODEL_FAST"], cache: createModelSettingsCache({ list: async () => rows, now: Date.now }) });

  it("uses the ops override over .env", async () => {
    const { model, ref } = await targetFor([rowFor("openrouter", "deepseek/x")], { AI_MODEL_AGENT: "proxy:gpt-6" })("agent");
    expect(ref).toEqual({ providerId: "openrouter", modelId: "deepseek/x" });
    expect(model).toMatchObject({ modelId: "deepseek/x" });
  });

  it("uses .env, then the default, for a role with no override", async () => {
    const target = targetFor([], { AI_MODEL_AGENT: "proxy:gpt-6" });
    expect((await target("agent")).ref).toEqual({ providerId: "proxy", modelId: "gpt-6" });
    expect((await target("fast")).ref).toEqual({ providerId: "proxy", modelId: "gpt-6-luna" });
  });

  it("an override whose provider is no longer registered gives way to .env (precedence, not a runtime fallback)", async () => {
    const onlyProxy = readAiEnv({ AI_PROXY_BASE_URL: FAKE_URL, AI_PROXY_API_KEY: FAKE_KEY }).providers;
    const { ref } = await targetFor([rowFor("openrouter", "deepseek/x")], { AI_MODEL_AGENT: "proxy:gpt-6" }, onlyProxy)("agent");
    expect(ref).toEqual({ providerId: "proxy", modelId: "gpt-6" });
  });

  it("still throws naming the env var when the .env value's provider is not registered", async () => {
    await expect(targetFor([], { AI_MODEL_AGENT: "openai:gpt-6" })("agent")).rejects.toThrow(/AI_MODEL_AGENT.*"openai".*OPENAI_API_KEY/);
  });

  it("fails the call when the settings were never read: the switch is not silently replaced by .env", async () => {
    const target = createTargetResolver({
      providers,
      envValue: () => "proxy:gpt-6",
      cache: createModelSettingsCache({ list: async () => { throw new Error("no table"); }, now: Date.now, firstRetryBackoffMs: 1 }),
    });
    await expect(target("agent")).rejects.toThrow("AI model settings unavailable");
  });
});
