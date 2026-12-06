import { start } from "workflow/api";

import { answerQuestionWorkflow } from "@/features/telegram/application/answer-workflow";
import { answerHookToken } from "@/features/telegram/domain/answer-job";
import { handleQueueCron } from "@/features/telegram/presentation/queue-cron-route";
import { startOnce } from "@/features/telegram/presentation/webhook-route";

export const maxDuration = 30;

// The same start as the webhook's: one run per question key while it is live.
const startAnswer = startOnce((job: Parameters<typeof answerQuestionWorkflow>[0]) => start(answerQuestionWorkflow, [job], { hook: { token: answerHookToken(job.key) } }));

export function GET(request: Request) {
  return handleQueueCron(request, startAnswer);
}
