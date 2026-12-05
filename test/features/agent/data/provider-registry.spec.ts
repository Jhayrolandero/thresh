import { isStepCount, streamText, tool } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { buildProviderRegistry } from "@/features/agent/data/provider-registry";

const sse = (...chunks: object[]) =>
  new Response([...chunks.map((c) => `data: ${JSON.stringify(c)}\n\n`), "data: [DONE]\n\n"].join(""), { headers: { "content-type": "text/event-stream" } });
const base = { id: "gen-1", object: "chat.completion.chunk", created: 1, model: "m" };
const usage = { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 };

describe("buildProviderRegistry: openrouter", () => {
  it("runs a tool the model calls and goes on to the answer (the finish reason reaches the SDK intact)", async () => {
    // Regression: an unmarked provider object made the SDK wrap the finish reason twice, so it never saw
    // "tool-calls": the tool was not run and the turn ended on the model's announcement text.
    const bodies: string[] = [];
    const replies = [
      () =>
        sse(
          { ...base, choices: [{ index: 0, delta: { role: "assistant", content: "I'll check now." }, finish_reason: null }] },
          { ...base, choices: [{ index: 0, delta: { tool_calls: [{ index: 0, id: "call_1", type: "function", function: { name: "read", arguments: "{}" } }] }, finish_reason: null }] },
          { ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage },
        ),
      () =>
        sse(
          { ...base, choices: [{ index: 0, delta: { role: "assistant", content: "It holds 2 coins." }, finish_reason: null }] },
          { ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage },
        ),
    ];
    const fetch = (async (_url: unknown, init?: { body?: unknown }) => {
      bodies.push(String(init?.body));
      return replies[bodies.length - 1]();
    }) as typeof globalThis.fetch;
    const registry = buildProviderRegistry({ openrouter: { apiKey: "k", fetch } } as never);

    let ran = 0;
    const result = streamText({
      model: registry.languageModel("openrouter:vendor/model"),
      prompt: "what is in the treasury?",
      maxRetries: 0,
      tools: { read: tool({ description: "read", inputSchema: z.object({}), execute: async () => ((ran += 1), { ok: true }) }) },
      stopWhen: isStepCount(4),
    });

    expect(await result.text).toBe("It holds 2 coins.");
    expect(ran).toBe(1);
    expect(bodies).toHaveLength(2);
  });
});
