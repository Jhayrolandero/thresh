import { z } from "zod";

import type { TransferLeg } from "../../domain/transfer-leg";

/** The kinds of row that move an amount between two owners; the rest (changeOwner, fee withdrawals) are not money in or out. */
const MONEY_TYPES = new Set(["transfer", "mint", "burn"]);

const rowDto = z.object({
  signature: z.string(),
  blockTime: z.number().nullable().optional(),
  type: z.string(),
  fromUserAccount: z.string().nullable().optional(),
  toUserAccount: z.string().nullable().optional(),
  mint: z.string().optional(),
  amount: z.string().regex(/^\d+$/).optional(),
  decimals: z.number().int().optional(),
});

/** getTransfersByAddress: result.data and the opaque paginationToken (null on the last page). */
export const transfersDto = z.object({
  result: z.object({ data: z.array(rowDto), paginationToken: z.string().nullable().optional() }),
});

/** The error body Helius sends for a refused JSON-RPC call. */
export const rpcErrorDto = z.object({ error: z.object({ code: z.number() }) });

export type TransfersDto = z.output<typeof transfersDto>;

/** Legs with an amount and a time; a row without either can't be placed in the list. */
export function toLegs(dto: TransfersDto): TransferLeg[] {
  const legs: TransferLeg[] = [];
  for (const row of dto.result.data) {
    if (!MONEY_TYPES.has(row.type) || row.blockTime == null || row.mint === undefined || row.amount === undefined || row.decimals === undefined) continue;
    legs.push({
      signature: row.signature,
      blockTime: row.blockTime,
      from: row.fromUserAccount ?? null,
      to: row.toUserAccount ?? null,
      mint: row.mint,
      rawAmount: row.amount,
      decimals: row.decimals,
    });
  }
  return legs;
}
