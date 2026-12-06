import { start } from "workflow/api";

import { answerQuestionWorkflow } from "@/features/telegram/application/answer-workflow";
import { saveActionWorkflow } from "@/features/telegram/application/save-workflow";
import { readWebhookSecret } from "@/features/telegram/data/telegram-env";
import { answerHookToken } from "@/features/telegram/domain/answer-job";
import { serverWebhookHandlers } from "@/features/telegram/presentation/server-webhook";
import { handleTelegramWebhook, startOnce } from "@/features/telegram/presentation/webhook-route";

/** The route only checks, admits and starts runs: a few database calls and at most one Telegram reply. */
export const maxDuration = 30;

// start() is called here, in the route file, because withWorkflow finds workflows by scanning route files for it.
const starters = {
  answer: startOnce((job: Parameters<typeof answerQuestionWorkflow>[0]) => start(answerQuestionWorkflow, [job], { hook: { token: answerHookToken(job.key) } })),
  save: startOnce((job: Parameters<typeof saveActionWorkflow>[0]) => start(saveActionWorkflow, [job], { hook: { token: `tg:save:${job.actionId}` } })),
};

export function POST(request: Request) {
  return handleTelegramWebhook(request, { secret: readWebhookSecret(), handlers: () => serverWebhookHandlers(starters) });
}
