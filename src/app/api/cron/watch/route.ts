import { handleCronRequest } from "@/features/watch/presentation/cron-route";

/** A tick reads every watched treasury; give it the longest a function may run on the Hobby plan. */
export const maxDuration = 60;

export function GET(request: Request) {
  return handleCronRequest(request);
}
