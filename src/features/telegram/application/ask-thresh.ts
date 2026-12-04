import type { OnboardingRun, RunOnboardingInput } from "@/features/agent/application/onboarding-agent";
import type { ChatTurn } from "@/features/agent/domain/chat-history";
import { CHAT_EMPTY_LINE } from "@/features/agent/domain/onboarding-copy";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

export type GroupQuestion = {
  text: string;
  /** Our own database's address and network for the group's treasury. */
  treasury: { address: string; network: SolanaNetwork };
  /** The bot message the member replied to, so "and now?" has something to follow. */
  repliedTo?: string;
};

/** Answers one question for a group: the plain text to send. Throws when nothing can be said. */
export type AskThresh = (question: GroupQuestion, signal?: AbortSignal) => Promise<string>;

type RunThresh = (input: RunOnboardingInput) => Promise<OnboardingRun>;

/**
 * The same Thresh agent and tools as the web chat, scoped to the group's
 * treasury. What is sent is the answer's text, plus the CoinGecko credit when
 * a CoinGecko reading was part of this run (decided from the steps that ran,
 * never from what the model wrote).
 */
export function createAskThresh(deps: { run: RunThresh; runInput: Pick<RunOnboardingInput, "deps" | "model"> }): AskThresh {
  return async (question, signal) => {
    const history: ChatTurn[] = question.repliedTo ? [{ role: "assistant", text: question.repliedTo }] : [];
    const run = await deps.run({
      ...deps.runInput,
      text: question.text,
      history,
      treasury: question.treasury,
      abortSignal: signal,
    });
    const answer = run.result?.summary ?? run.undecidedLine ?? run.reply ?? CHAT_EMPTY_LINE;
    const usedCoinGecko = run.steps.some((step) => step.dataSource === "coingecko" && step.status === "done");
    return usedCoinGecko ? `${answer}\n\n${COINGECKO_ATTRIBUTION}` : answer;
  };
}
