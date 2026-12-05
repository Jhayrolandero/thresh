import { describe, expect, it } from "vitest";

import { MODEL_ID_PATTERN, MODEL_SUGGESTIONS, resolveRole } from "@/features/agent/domain/model-settings";
import { PROVIDER_IDS } from "@/features/agent/domain/ai-config";

const ALL = ["proxy", "openai", "anthropic", "openrouter"];
const override = { provider: "openrouter", model: "deepseek/deepseek-v4.1-flash-1017" };

describe("resolveRole (ops override > .env > default)", () => {
  it("uses the ops override over .env when its provider is registered", () => {
    expect(resolveRole({ role: "agent", row: override, envValue: "proxy:gpt-6", registered: ALL })).toEqual({
      ref: { providerId: "openrouter", modelId: "deepseek/deepseek-v4.1-flash-1017" },
      source: "ops",
      staleOverride: null,
    });
  });

  it("uses .env when there is no override, and says so", () => {
    expect(resolveRole({ role: "agent", row: null, envValue: "openai:gpt-6", registered: ALL })).toMatchObject({
      ref: { providerId: "openai", modelId: "gpt-6" },
      source: "env",
    });
  });

  it("uses the default when neither is set (blank counts as unset)", () => {
    expect(resolveRole({ role: "fast", row: null, envValue: "  ", registered: ALL })).toMatchObject({
      ref: { providerId: "proxy", modelId: "gpt-6-luna" },
      source: "default",
    });
  });

  it("treats a row with a null provider and model as no override (a reset row, or one made by a recorded error)", () => {
    expect(resolveRole({ role: "agent", row: { provider: null, model: null }, envValue: undefined, registered: ALL })).toMatchObject({
      ref: { providerId: "proxy", modelId: "gpt-6.1-sol" },
      source: "default",
      staleOverride: null,
    });
  });

  it("falls back to .env when the saved provider is no longer registered, and flags the override as stale", () => {
    const result = resolveRole({ role: "agent", row: override, envValue: "proxy:gpt-6", registered: ["proxy"] });
    expect(result).toEqual({
      ref: { providerId: "proxy", modelId: "gpt-6" },
      source: "env",
      staleOverride: { providerId: "openrouter", modelId: "deepseek/deepseek-v4.1-flash-1017" },
    });
  });

  it("does not read a malformed .env value when the override is usable, but throws naming the variable otherwise", () => {
    expect(resolveRole({ role: "agent", row: override, envValue: "garbage", registered: ALL }).source).toBe("ops");
    expect(() => resolveRole({ role: "agent", row: null, envValue: "garbage", registered: ALL })).toThrow(/AI_MODEL_AGENT is malformed/);
  });
});

describe("model ids and suggestions", () => {
  it("accepts ids with slashes, dots and colons, rejects spaces and URLs", () => {
    for (const ok of ["gpt-6.1-sol", "deepseek/deepseek-v4.1-flash-1017", "llama3:8b"]) expect(MODEL_ID_PATTERN.test(ok)).toBe(true);
    for (const bad of ["", "a b", "x?y=1", "-x", "a;b"]) expect(MODEL_ID_PATTERN.test(bad)).toBe(false);
  });

  it("suggests the shipped defaults and the openrouter model, and every suggestion is a valid id", () => {
    expect(MODEL_SUGGESTIONS.proxy).toEqual(expect.arrayContaining(["gpt-6.1-sol", "gpt-6-luna"]));
    expect(MODEL_SUGGESTIONS.openrouter).toContain("deepseek/deepseek-v4.1-flash-1017");
    for (const id of PROVIDER_IDS) for (const model of MODEL_SUGGESTIONS[id]) expect(MODEL_ID_PATTERN.test(model)).toBe(true);
  });
});
