import { z } from "zod";

import type { CoinMatch, SolanaToken } from "../../../domain/solana-token";

/** GET /search: coins matching a query, best known first. */
export const searchDto = z
  .object({
    coins: z.array(z.object({ id: z.string(), symbol: z.string(), name: z.string(), market_cap_rank: z.number().nullable().optional() }).loose()).default([]),
  })
  .loose();

/** GET /coins/{id} and /coins/{platform}/contract/{address}: only what names a coin's Solana token. */
export const coinDetailDto = z
  .object({
    id: z.string(),
    symbol: z.string(),
    name: z.string(),
    detail_platforms: z.record(z.string(), z.object({ decimal_place: z.number().nullable().optional(), contract_address: z.string().optional() }).loose().nullable()).optional(),
  })
  .loose();

export const toCoinMatches = (dto: z.output<typeof searchDto>): CoinMatch[] =>
  dto.coins.map((c) => ({ coinId: c.id, symbol: c.symbol.toUpperCase(), name: c.name, rank: c.market_cap_rank ?? null }));

/** The coin's Solana token, or null when it has none (or no decimals listed: an amount could not be read). */
export function toSolanaToken(dto: z.output<typeof coinDetailDto>): SolanaToken | null {
  const solana = dto.detail_platforms?.solana;
  const mint = solana?.contract_address?.trim();
  if (!mint || solana?.decimal_place === null || solana?.decimal_place === undefined) return null;
  return { coinId: dto.id, symbol: dto.symbol.toUpperCase(), name: dto.name, mint, decimals: solana.decimal_place };
}
