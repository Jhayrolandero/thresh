import { createUIMessageStream, createUIMessageStreamResponse, type LanguageModel } from "ai";
import { z } from "zod";

import { createCoinGeckoClient } from "@/features/treasury/data/coingecko/coingecko-client";
import { readCoinGeckoKey } from "@/features/treasury/data/coingecko/coingecko-env";
import { getHoldingsSummary } from "@/features/treasury/data/coingecko/holdings-summary";
import { createServerSolanaRpc } from "@/features/treasury/data/solana/server-rpc";

import { getModel } from "../application/get-model";
import { runOnboarding } from "../application/onboarding-agent";
import type { OnboardingDeps } from "../application/onboarding-session";
import { MAX_ONBOARD_TEXT, type OnboardUIMessage } from "./onboard-message";

/** Same ceiling as the Solana client: a slow CoinGecko call must not hang onboarding. */
const COINGECKO_TIMEOUT_MS = 8000;

/** The useChat/DefaultChatTransport body; we read the last user message's text. */
const requestBody = z.object({
  messages: z
    .array(
      z.object({
        role: z.string(),
        parts: z.array(z.object({ type: z.string(), text: z.string().optional() })),
      }),
    )
    .min(1),
});

export type OnboardHandlerDeps = {
  deps: () => OnboardingDeps;
  model: () => LanguageModel;
};

/** Builds the POST handler. Injected deps keep it testable without network or env. */
export function createOnboardHandler({ deps, model }: OnboardHandlerDeps) {
  return async function handleOnboard(request: Request): Promise<Response> {
    const text = await readUserText(request);
    if (text === null) return Response.json({ error: "Send the text to check." }, { status: 400 });
    if (text.length > MAX_ONBOARD_TEXT) return Response.json({ error: "That is too long to check." }, { status: 400 });

    const stream = createUIMessageStream<OnboardUIMessage>({
      execute: async ({ writer }) => {
        const run = await runOnboarding({
          text,
          deps: deps(),
          model,
          abortSignal: request.signal,
          onStep: (step) => writer.write({ type: "data-step", id: step.id, data: step }),
        });
        const outcome = { result: run.result, agent: run.agent, ...(run.undecidedLine ? { undecidedLine: run.undecidedLine } : {}) };
        writer.write({ type: "data-outcome", id: "outcome", data: outcome });
      },
      // Never forward raw errors: they can carry hosts or keys.
      onError: () => "Thresh hit an error. Try again.",
    });
    return createUIMessageStreamResponse({ stream });
  };
}

async function readUserText(request: Request): Promise<string | null> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  const parsed = requestBody.safeParse(body);
  if (!parsed.success) return null;
  const lastUser = parsed.data.messages.findLast((m) => m.role === "user");
  const text = lastUser?.parts.flatMap((p) => (p.type === "text" && p.text ? [p.text] : [])).join("\n");
  return text && text.trim() ? text : null;
}

/** Real clients: Solana RPC per network from env, CoinGecko from COIN_GECKO_KEY (read per call, so a missing key fails that row only). */
export function createServerOnboardingDeps(): OnboardingDeps {
  return {
    rpc: { mainnet: createServerSolanaRpc("mainnet"), devnet: createServerSolanaRpc("devnet") },
    getHoldings: (address, signal) =>
      getHoldingsSummary(
        createCoinGeckoClient({
          apiKey: readCoinGeckoKey(),
          // The run's signal cancels it too (deadline, or the user left).
          fetch: (url, init) => fetch(url, { ...init, signal: AbortSignal.any([signal, AbortSignal.timeout(COINGECKO_TIMEOUT_MS)]) }),
        }),
        address,
      ),
  };
}

export const handleOnboardRequest = createOnboardHandler({
  deps: createServerOnboardingDeps,
  model: () => getModel("fast"),
});
