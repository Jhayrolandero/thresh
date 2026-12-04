import { createUIMessageStream, createUIMessageStreamResponse, type LanguageModel } from "ai";
import { z } from "zod";

import type { CompileResult } from "@/features/rules/application/compile-rule";
import type { OnboardRules } from "@/features/rules/application/onboarding-rules";
import { createTokenResolver } from "@/features/rules/application/resolve-swap-token";
import { suggestRules } from "@/features/rules/application/server-rules";
import { renameServerTreasuriesAt } from "@/features/treasury/application/server-treasuries";
import { createServerCoinGeckoClient } from "@/features/treasury/data/coingecko/server-client";
import { readServerHoldings } from "@/features/treasury/data/coingecko/server-holdings";
import { createServerSolanaRpc } from "@/features/treasury/data/solana/server-rpc";
import { draftVoteForRule, listRulesAt } from "@/features/vote-drafts/application/server-vote-drafts";

import { readThreshWalletAddresses } from "../data/thresh-wallets";
import { getModel } from "../application/get-model";
import { runOnboarding } from "../application/onboarding-agent";
import type { OnboardingDeps } from "../application/onboarding-session";
import { MAX_CHAT_TEXT, sanitizeChat } from "../domain/chat-history";
import { watchTarget, type WatchTarget } from "../domain/onboarding";
import type { OnboardUIMessage } from "./onboard-message";

/** The useChat/DefaultChatTransport body: the whole conversation. sanitizeChat keeps only the user and assistant text. */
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
  /** Rule cards for a treasury that can be watched; without it, no cards are sent. */
  suggest?: (target: WatchTarget, proposals: readonly CompileResult[]) => Promise<OnboardRules>;
};

/** Builds the POST handler. Injected deps keep it testable without network or env. */
export function createOnboardHandler({ deps, model, suggest }: OnboardHandlerDeps) {
  return async function handleOnboard(request: Request): Promise<Response> {
    const chat = await readChat(request);
    if (chat === null) return Response.json({ error: "Send a message to Thresh." }, { status: 400 });
    if (chat.text.length > MAX_CHAT_TEXT) return Response.json({ error: "That message is too long." }, { status: 400 });

    const stream = createUIMessageStream<OnboardUIMessage>({
      execute: async ({ writer }) => {
        // One text part per model call that writes an answer; the page shows the last.
        const textIds = new Set<string>();
        const run = await runOnboarding({
          text: chat.text,
          history: chat.history,
          deps: deps(),
          model,
          abortSignal: request.signal,
          onStep: (step) => writer.write({ type: "data-step", id: step.id, data: step }),
          onText: (step, delta) => {
            const id = `text-${step}`;
            if (!textIds.has(id)) {
              textIds.add(id);
              writer.write({ type: "text-start", id });
            }
            writer.write({ type: "text-delta", id, delta });
          },
        });
        for (const id of textIds) writer.write({ type: "text-end", id });
        const outcome = {
          result: run.result,
          agent: run.agent,
          ...(run.undecidedLine ? { undecidedLine: run.undecidedLine } : {}),
          ...(run.reply ? { reply: run.reply } : {}),
        };
        writer.write({ type: "data-outcome", id: "outcome", data: outcome });
        if (run.renamed?.length) writer.write({ type: "data-renamed", id: "renamed", data: run.renamed });
        if (run.votes?.length) writer.write({ type: "data-votes", id: "votes", data: run.votes.map((v) => ({ status: v.status, draft: v.draft })) });
        // After the answer: the starter rules and the member's own, checked on the treasury's data.
        const target = watchTarget(run.result);
        if (suggest && target && !request.signal.aborted) {
          writer.write({ type: "data-rules", id: "rules", data: await suggest(target, run.ruleProposals) });
        }
      },
      // Never forward raw errors: they can carry hosts or keys.
      onError: () => "Thresh hit an error. Try again.",
    });
    return createUIMessageStreamResponse({ stream });
  };
}

async function readChat(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return null;
  }
  const parsed = requestBody.safeParse(body);
  return parsed.success ? sanitizeChat(parsed.data.messages) : null;
}

/** Real clients: Solana RPC per network from env, CoinGecko from COIN_GECKO_KEY. */
export function createServerOnboardingDeps(): OnboardingDeps {
  return {
    rpc: { mainnet: createServerSolanaRpc("mainnet"), devnet: createServerSolanaRpc("devnet") },
    // The run's signal cancels it too (deadline, or the user left).
    getHoldings: readServerHoldings,
    // Public halves only, derived from the proposer secrets on the server.
    threshWallets: readThreshWalletAddresses(),
    rename: renameServerTreasuriesAt,
    votes: { listRules: listRulesAt, draft: draftVoteForRule },
    resolveToken: createTokenResolver(createServerCoinGeckoClient()),
  };
}

export const handleOnboardRequest = createOnboardHandler({
  deps: createServerOnboardingDeps,
  model: () => getModel("fast"),
  suggest: suggestRules,
});
