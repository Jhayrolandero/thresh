import { describe, expect, it } from "vitest";

import { parseModelRef, toRegistryId } from "@/features/agent/domain/model-role";

describe("parseModelRef", () => {
  it("splits provider and model", () => {
    expect(parseModelRef("proxy:gpt-6-luna", "AI_MODEL_FAST")).toEqual({
      providerId: "proxy",
      modelId: "gpt-6-luna",
    });
  });

  it("splits on the first colon only", () => {
    expect(parseModelRef("proxy:llama3:8b", "AI_MODEL_FAST")).toEqual({
      providerId: "proxy",
      modelId: "llama3:8b",
    });
  });

  it.each(["", "gpt-6-luna", ":gpt-6-luna", "proxy:", "proxy:  "])(
    "rejects malformed %j and names the env var",
    (value) => {
      expect(() => parseModelRef(value, "AI_MODEL_AGENT")).toThrow(
        /AI_MODEL_AGENT is malformed/,
      );
    },
  );

  it("round-trips through toRegistryId", () => {
    const ref = parseModelRef("openai:gpt-6", "AI_MODEL_AGENT");
    expect(toRegistryId(ref)).toBe("openai:gpt-6");
  });
});
