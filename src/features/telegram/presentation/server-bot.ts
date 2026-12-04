import "server-only";

import type { Bot } from "grammy";

import { getModel } from "@/features/agent/application/get-model";
import { runOnboarding } from "@/features/agent/application/onboarding-agent";
import { createServerOnboardingDeps } from "@/features/agent/presentation/onboard-route";
import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";

import { createAskThresh } from "../application/ask-thresh";
import { createMessageHandler } from "../application/handle-message";
import { TelegramRepository } from "../data/telegram-repository";
import { readBotToken } from "../data/telegram-env";
import { createChatLimiter } from "../domain/chat-limiter";
import { createBot } from "./create-bot";

/** The real bot: Neon, the real model and Solana and CoinGecko clients. Long polling runs it locally; a webhook route can wrap the same bot at deploy time. */
export function createServerBot(): Bot {
  const db = createServerDb();
  const treasuries = new TreasuryRepository(db);
  const telegram = new TelegramRepository(db);
  const limiter = createChatLimiter({ now: Date.now });
  const ask = createAskThresh({
    run: runOnboarding,
    runInput: { deps: createServerOnboardingDeps(), model: () => getModel("fast") },
  });
  return createBot(readBotToken(), {
    build: (api, bot) => createMessageHandler({ bot, api, telegram, treasuries, ask, limiter, now: Date.now }),
  });
}
