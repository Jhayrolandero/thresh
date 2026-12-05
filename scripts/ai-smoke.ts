/**
 * Live check against the configured provider: role `fast`, one tool, prints
 * the tool call name and args only. Never prints env values or raw errors
 * (they can carry the proxy host).
 * Run: pnpm ai:smoke
 */
import { config } from "dotenv";
import { generateText, tool } from "ai";
import { z } from "zod";

import { getModel } from "@/features/agent/application/get-model";

config({ quiet: true });

async function main() {
  const result = await generateText({
    model: getModel("fast"),
    prompt: "What is the current price of bitcoin in USD? Use the tool.",
    tools: {
      // No execute: we only want to see the model ask for the tool.
      get_price: tool({
        description: "Get the current USD price of a coin.",
        inputSchema: z.object({ coin: z.string().describe("CoinGecko coin id, e.g. bitcoin") }),
      }),
    },
  });

  const call = result.toolCalls.find((c) => c.toolName === "get_price");
  if (!call) {
    console.error("FAIL: the model returned no get_price tool call.");
    process.exit(1);
  }
  // The model that actually answered (shows OpenRouter after a fallback).
  console.log(`answered by: ${result.response.modelId}`);
  console.log(`tool call: ${call.toolName} ${JSON.stringify(call.input)}`);
}

main().catch((error: unknown) => {
  const e = error as { name?: string; statusCode?: number; message?: string };
  // Our own config errors (env var + provider id) are safe to show; SDK errors are not.
  const ours = /^AI_(MODEL|PROXY|FALLBACK)_/.test(e.message ?? "");
  console.error(
    ours ? `FAIL: ${e.message}` : `FAIL: ${e.name ?? "Error"}${e.statusCode ? ` (status ${e.statusCode})` : ""}`,
  );
  process.exit(1);
});
