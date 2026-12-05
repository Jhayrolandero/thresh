import "server-only";

import type { Bot } from "grammy";

import { getModel } from "@/features/agent/application/get-model";
import { runOnboarding } from "@/features/agent/application/onboarding-agent";
import { createServerOnboardingDeps } from "@/features/agent/presentation/onboard-route";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { ruleSnapshotFrom } from "@/features/rules/application/rule-snapshot";
import { getCachedSources } from "@/features/treasury/application/server-dashboard";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { recordActivity } from "@/features/ops/application/server-activity";
import { AlertRepository } from "@/features/watch/data/alert-repository";
import { readAppBaseUrl } from "@/features/watch/data/watch-env";
import { draftVoteForRule } from "@/features/vote-drafts/application/server-vote-drafts";

import { createAskThresh, type HeldCoins } from "../application/ask-thresh";
import { createCallbackHandler } from "../application/handle-callback";
import { executeAction } from "../application/execute-action";
import { createAnswerProgress } from "../application/answer-progress";
import { createMessageHandler } from "../application/handle-message";
import { TelegramRepository } from "../data/telegram-repository";
import { readBotToken, readMiniAppUrl } from "../data/telegram-env";
import { createChatLimiter } from "../domain/chat-limiter";
import { createChatMemory } from "../domain/chat-memory";
import { createBot } from "./create-bot";

/** The coins the treasury holds, read on the dashboard's own sources; null when holdings can't be read (devnet has none). */
const heldCoins: HeldCoins = async (treasury) => {
  const snapshot = await ruleSnapshotFrom(getCachedSources(treasury.address, treasury.network), { needsHistory: false });
  return snapshot.holdings.status === "ok" ? new Set(snapshot.holdings.data.coins.map((c) => c.symbol)) : null;
};

/** The real bot: Neon, the real model and Solana and CoinGecko clients. Long polling runs it locally; a webhook route can wrap the same bot at deploy time. */
export function createServerBot(): Bot {
  const db = createServerDb();
  const treasuries = new TreasuryRepository(db);
  const telegram = new TelegramRepository(db);
  const limiter = createChatLimiter({ now: Date.now });
  // The bot runs as one long-lived process (long polling): its chat memory lives here, in memory, and a restart forgets it.
  const memory = createChatMemory({ now: Date.now });
  const ask = createAskThresh({
    run: runOnboarding,
    runInput: { deps: createServerOnboardingDeps(), model: () => getModel("fast") },
    heldCoins,
  });
  const executeDeps = {
    manage: { treasuries, rules: new RuleRepository(db) },
    treasuries,
    draftVote: draftVoteForRule,
    record: recordActivity,
    voteLinks: { appBaseUrl: readAppBaseUrl(), miniAppUrl: readMiniAppUrl() },
  };
  const alerts = new AlertRepository(db);
  return createBot(readBotToken(), {
    build: (api, bot) => {
      const message = createMessageHandler({ bot, api, telegram, treasuries, ask, alerts, limiter, memory, now: Date.now, record: recordActivity, progress: createAnswerProgress({ api, now: Date.now }) });
      return {
        message,
        callback: createCallbackHandler({
          api,
          telegram,
          treasuries,
          execute: (target, action, by) => executeAction(executeDeps, target, action, by),
          resume: message.resume,
          now: Date.now,
        }),
      };
    },
  });
}
