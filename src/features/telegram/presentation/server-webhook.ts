import "server-only";

import { createServerTelegramDeps } from "../application/server-answer";
import { createCallbackHandler, type SaveJob } from "../application/handle-callback";
import { createMessageHandler } from "../application/handle-message";
import { createBotApi, createTelegramApi } from "../data/telegram-api";
import { readSendingBotToken, readTelegramApiRoot } from "../data/telegram-env";
import type { AnswerJob } from "../domain/answer-job";
import type { BotHandlers } from "./create-bot";

export type RunStarters = { answer: (job: AnswerJob) => Promise<void>; save: (job: SaveJob) => Promise<void> };

let built: Promise<BotHandlers> | undefined;

/**
 * The webhook's handlers on the real services, built once per instance (the bot's id comes from one getMe).
 * Questions and Saves go to the given starters (workflow runs); links, refusals and the quick replies are
 * handled inline. A failed build is forgotten, so the next update tries again.
 */
export function serverWebhookHandlers(starters: RunStarters): Promise<BotHandlers> {
  built ??= (async () => {
    const botApi = createBotApi(readSendingBotToken(), readTelegramApiRoot());
    const deps = createServerTelegramDeps({ api: createTelegramApi(botApi) });
    const me = await botApi.getMe();
    if (!me.username) throw new Error("the bot has no username");
    const message = createMessageHandler({ ...deps, bot: { id: me.id, username: me.username }, dispatch: starters.answer });
    const callback = createCallbackHandler({ ...deps, resume: message.resume, dispatchSave: starters.save });
    return { message, callback };
  })().catch((error: unknown) => {
    built = undefined;
    throw error;
  });
  return built;
}
