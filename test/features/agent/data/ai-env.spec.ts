import { describe, expect, it } from "vitest";

import { readAiEnv } from "@/features/agent/data/ai-env";

describe("readAiEnv", () => {
  it("uses the default roles and registers nothing from an empty env", () => {
    const config = readAiEnv({});
    expect(config.providers).toEqual({});
    expect(config.roles.agent).toEqual({ providerId: "proxy", modelId: "gpt-6.1-sol" });
    expect(config.roles.fast).toEqual({ providerId: "proxy", modelId: "gpt-6-luna" });
  });

  it("registers the proxy only when both URL and key are set", () => {
    const urlOnly = readAiEnv({ AI_PROXY_BASE_URL: "http://proxy.test/v1", AI_PROXY_API_KEY: "" });
    expect(urlOnly.providers.proxy).toBeUndefined();

    const both = readAiEnv({ AI_PROXY_BASE_URL: "http://proxy.test/v1", AI_PROXY_API_KEY: "k" });
    expect(both.providers.proxy).toEqual({ baseURL: "http://proxy.test/v1", apiKey: "k" });
  });

  it("registers openai and anthropic from their own keys, treating blanks as unset", () => {
    const config = readAiEnv({ OPENAI_API_KEY: "o", ANTHROPIC_API_KEY: "  " });
    expect(config.providers).toEqual({ openai: { apiKey: "o" } });
  });

  it("registers openrouter from OPENROUTER_API_KEY, treating a blank as unset", () => {
    expect(readAiEnv({ OPENROUTER_API_KEY: "r" }).providers).toEqual({ openrouter: { apiKey: "r" } });
    expect(readAiEnv({ OPENROUTER_API_KEY: " " }).providers.openrouter).toBeUndefined();
  });

  it("keeps the slash in an openrouter model id", () => {
    const config = readAiEnv({ AI_MODEL_FAST: "openrouter:deepseek/deepseek-v4.1-flash-1017" });
    expect(config.roles.fast).toEqual({ providerId: "openrouter", modelId: "deepseek/deepseek-v4.1-flash-1017" });
  });

  it("reads role overrides", () => {
    const config = readAiEnv({ AI_MODEL_AGENT: "anthropic:claude-x", AI_MODEL_FAST: "openai:gpt-6-mini" });
    expect(config.roles.agent).toEqual({ providerId: "anthropic", modelId: "claude-x" });
    expect(config.roles.fast).toEqual({ providerId: "openai", modelId: "gpt-6-mini" });
  });

  it("throws naming the env var for a malformed role", () => {
    expect(() => readAiEnv({ AI_MODEL_FAST: "no-colon" })).toThrow(/AI_MODEL_FAST is malformed/);
  });
});
