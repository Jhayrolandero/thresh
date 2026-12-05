import { describe, expect, it } from "vitest";

import { readAiEnv } from "@/features/agent/data/ai-env";
import { createModelResolver } from "@/features/agent/application/get-model";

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

  it("returns the plain primary model (no wrapper) when there is no fallback", () => {
    const resolve = createModelResolver(readAiEnv({ AI_PROXY_BASE_URL: FAKE_URL, AI_PROXY_API_KEY: FAKE_KEY }));
    expect(String((resolve("fast") as { provider: string }).provider)).toContain("cliproxyapi");
  });

  it("wraps the primary with the OpenRouter fallback when OPENROUTER_API_KEY is set", async () => {
    const lines: string[] = [];
    const resolve = createModelResolver(
      readAiEnv({ AI_PROXY_BASE_URL: FAKE_URL, AI_PROXY_API_KEY: FAKE_KEY, OPENROUTER_API_KEY: FAKE_KEY }),
      (line) => lines.push(line),
    );
    const model = resolve("fast");
    // Still the primary's identity, so callers and logs see no change.
    expect(model).toMatchObject({ modelId: "gpt-6-luna" });
    expect(String((model as { provider: string }).provider)).toContain("cliproxyapi");
  });

  it("does not wrap when the primary is already the fallback model", () => {
    const resolve = createModelResolver(
      readAiEnv({ OPENROUTER_API_KEY: FAKE_KEY, AI_MODEL_FAST: "openrouter:deepseek/deepseek-v4.1-flash-1017" }),
    );
    expect(resolve("fast")).toMatchObject({ modelId: "deepseek/deepseek-v4.1-flash-1017" });
  });

  it("throws naming AI_FALLBACK_* when an explicit fallback provider is not registered", () => {
    const resolve = createModelResolver(
      readAiEnv({ AI_PROXY_BASE_URL: FAKE_URL, AI_PROXY_API_KEY: FAKE_KEY, AI_FALLBACK_FAST: "anthropic:claude-x" }),
    );
    expect(() => resolve("fast")).toThrow(/AI_FALLBACK_FAST.*"anthropic".*ANTHROPIC_API_KEY/);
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
