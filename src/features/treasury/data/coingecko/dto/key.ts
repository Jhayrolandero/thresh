import { z } from "zod";

import type { KeyInfo } from "../../../domain/key-info";

/** GET /key on the Pro API (shape recorded in experiments/coingecko-contract-check/key-check.json). Other fields are ignored. */
export const keyDto = z.object({
  plan: z.string(),
  rate_limit_request_per_minute: z.number(),
  monthly_call_credit: z.number(),
  current_total_monthly_calls: z.number(),
  current_remaining_monthly_calls: z.number(),
});

export function toKeyInfo(dto: z.infer<typeof keyDto>): KeyInfo {
  return {
    plan: dto.plan,
    ratePerMinute: dto.rate_limit_request_per_minute,
    monthlyCredit: dto.monthly_call_credit,
    callsThisMonth: dto.current_total_monthly_calls,
    remainingThisMonth: dto.current_remaining_monthly_calls,
  };
}
