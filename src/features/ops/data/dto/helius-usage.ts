import { z } from "zod";

import type { HeliusUsage } from "../../domain/helius-usage";

/**
 * GET /v0/admin/projects/{id}/usage. Shape recorded 2026-12-06 on the free plan (test/fixtures/helius/usage-recorded-2026-12-06.json).
 * billingCycle is null there, so it is accepted as anything; unknown keys (other credit kinds) are ignored.
 */
export const heliusUsageDto = z.looseObject({
  creditsRemaining: z.number(),
  creditsUsed: z.number(),
  prepaidCreditsRemaining: z.number(),
  creditCycle: z.looseObject({ start: z.string(), end: z.string() }).nullable(),
  subscriptionDetails: z.looseObject({
    billingCycle: z.unknown(),
    creditsLimit: z.number(),
    plan: z.string(),
  }),
  credits: z.looseObject({ enhancedApi: z.number() }),
});

export function toHeliusUsage(dto: z.infer<typeof heliusUsageDto>): HeliusUsage {
  return {
    plan: dto.subscriptionDetails.plan,
    creditsRemaining: dto.creditsRemaining,
    creditsLimit: dto.subscriptionDetails.creditsLimit,
    creditsUsed: dto.creditsUsed,
    enhancedApiCredits: dto.credits.enhancedApi,
    cycle: dto.creditCycle ? { start: dto.creditCycle.start, end: dto.creditCycle.end } : null,
    prepaidRemaining: dto.prepaidCreditsRemaining > 0 ? dto.prepaidCreditsRemaining : null,
  };
}
