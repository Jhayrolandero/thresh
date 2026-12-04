import { z } from "zod";

import type { PoolDepth } from "../../../domain/pool-depth";
import { decimalString } from "../decimal";

const relationDto = z.object({ data: z.object({ id: z.string() }).nullable() }).optional();

const poolDto = z.object({
  attributes: z.object({
    address: z.string(),
    name: z.string(),
    reserve_in_usd: decimalString.nullable(),
    volume_usd: z.object({ h24: decimalString.nullable().optional() }).optional(),
  }),
  relationships: z
    .object({ base_token: relationDto, quote_token: relationDto, dex: relationDto })
    .optional(),
});

export const tokenPoolsDto = z.object({ data: z.array(poolDto) });

export function toPoolDepths(dto: z.infer<typeof tokenPoolsDto>): PoolDepth[] {
  return dto.data.map(({ attributes: a, relationships: r }) => ({
    poolAddress: a.address,
    name: a.name,
    dexId: r?.dex?.data?.id ?? null,
    liquidityUsd: a.reserve_in_usd,
    volume24hUsd: a.volume_usd?.h24 ?? null,
    baseTokenId: r?.base_token?.data?.id ?? null,
    quoteTokenId: r?.quote_token?.data?.id ?? null,
  }));
}
