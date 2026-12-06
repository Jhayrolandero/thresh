import "server-only";

import { getModel } from "@/features/agent/application/get-model";
import { runOnboarding } from "@/features/agent/application/onboarding-agent";
import { createServerOnboardingDeps } from "@/features/agent/presentation/onboard-route";
import { recordActivity } from "@/features/ops/application/server-activity";
import { ruleSnapshotFrom } from "@/features/rules/application/rule-snapshot";
import { coinPricesOf } from "@/features/rules/domain/price-level";
import { RuleRepository } from "@/features/rules/data/rule-repository";
import { getCachedSources } from "@/features/treasury/application/server-dashboard";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { draftVoteForRule } from "@/features/vote-drafts/application/server-vote-drafts";
import { AlertRepository } from "@/features/watch/data/alert-repository";
import { readAppBaseUrl } from "@/features/watch/data/watch-env";

import { ChatQuestionRepository } from "../data/chat-question-repository";
import { ChatTurnRepository } from "../data/chat-turn-repository";
import { ProgressRepository } from "../data/progress-repository";
import { createBotApi, createTelegramApi } from "../data/telegram-api";
import { readSendingBotToken, readMiniAppUrl, readTelegramApiRoot } from "../data/telegram-env";
import { TelegramRepository } from "../data/telegram-repository";
import type { TelegramApi } from "../domain/telegram-api";
import { createAnswerProgress } from "./answer-progress";
import { createQuestionAnswerer } from "./answer-question";
import { createAskThresh, type CoinPricesOf, type HeldCoins } from "./ask-thresh";
import { executeAction } from "./execute-action";
import { createActionFinisher } from "./handle-callback";

/** The coins the treasury holds, read on the dashboard's own sources; null when holdings can't be read (devnet has none). */
const heldCoins: HeldCoins = async (treasury) => {
  const snapshot = await ruleSnapshotFrom(getCachedSources(treasury.address, treasury.network), { needsHistory: false });
  return snapshot.holdings.status === "ok" ? new Set(snapshot.holdings.data.coins.map((c) => c.symbol)) : null;
};

/** The coins' prices on the same read; null when holdings can't be read (devnet coins have none). */
const coinPrices: CoinPricesOf = async (treasury) => coinPricesOf(await ruleSnapshotFrom(getCachedSources(treasury.address, treasury.network), { needsHistory: false }));

/**
 * Everything the bot's handlers and answer steps need, on Neon and the real model, Solana and CoinGecko
 * clients. Every piece of state lives in Neon (chat guard, memory, progress), so the webhook, each workflow
 * step and the polling bot share it. The model is resolved inside the agent call (getModel: the ops switch),
 * never passed between steps. api: the Telegram client to use (default: the answering bot, see readSendingBotToken).
 */
export function createServerTelegramDeps(options: { api?: TelegramApi } = {}) {
  const db = createServerDb();
  const now = Date.now;
  const api = options.api ?? createTelegramApi(createBotApi(readSendingBotToken(), readTelegramApiRoot()));
  const treasuries = new TreasuryRepository(db);
  const telegram = new TelegramRepository(db);
  const ask = createAskThresh({
    run: runOnboarding,
    runInput: { deps: createServerOnboardingDeps(), model: () => getModel("fast") },
    heldCoins,
    coinPrices,
  });
  const executeDeps = {
    manage: { treasuries, rules: new RuleRepository(db) },
    treasuries,
    draftVote: draftVoteForRule,
    record: recordActivity,
    voteLinks: { appBaseUrl: readAppBaseUrl(), miniAppUrl: readMiniAppUrl() },
  };
  return {
    api,
    telegram,
    treasuries,
    ask,
    alerts: new AlertRepository(db),
    limiter: new ChatQuestionRepository(db, now),
    memory: new ChatTurnRepository(db, now),
    progress: createAnswerProgress({ api, now, store: new ProgressRepository(db, now) }),
    now,
    record: recordActivity,
    execute: (target: Parameters<typeof executeAction>[1], action: Parameters<typeof executeAction>[2], by: number) => executeAction(executeDeps, target, action, by),
  };
}

export type ServerTelegramDeps = ReturnType<typeof createServerTelegramDeps>;

/** The answer steps on the real services (one per workflow step: each step builds its own). */
export const createServerAnswerer = () => createQuestionAnswerer(createServerTelegramDeps());

/** Save's finishing step on the real services. */
export const createServerActionFinisher = () => createActionFinisher(createServerTelegramDeps());
