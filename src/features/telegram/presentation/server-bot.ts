import "server-only";

import type { Bot } from "grammy";
import type { Update } from "grammy/types";

import { createServerTelegramDeps } from "../application/server-answer";
import { createCallbackHandler } from "../application/handle-callback";
import { createMessageHandler } from "../application/handle-message";
import { readDevBotToken, readTelegramApiRoot } from "../data/telegram-env";
import { createBot } from "./create-bot";

/**
 * The polling bot (pnpm bot), always on the dev bot's token (DEV_BOT_TOKEN). Same handlers and the same
 * Neon state as the webhook; questions are answered in this process, by the same steps the workflow runs.
 * intercept: see createBot (forwarding to a local webhook).
 */
export function createServerBot(options: { intercept?: (update: Update) => Promise<boolean> } = {}): Bot {
  const apiRoot = readTelegramApiRoot();
  return createBot(readDevBotToken(), {
    apiRoot,
    intercept: options.intercept,
    build: (api, bot) => {
      const deps = createServerTelegramDeps({ api });
      const message = createMessageHandler({ ...deps, bot });
      return { message, callback: createCallbackHandler({ ...deps, resume: message.resume }) };
    },
  });
}
