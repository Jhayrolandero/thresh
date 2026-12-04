import { z } from "zod";

import type { Holding, WalletBalances } from "../../../domain/holding";
import type { Transfer } from "../../../domain/transfer";
import { decimalString, rawToAmount } from "../decimal";

const balanceDto = z.object({
  network: z.string(),
  address: z.string(),
  token_type: z.string(),
  name: z.string().nullable(),
  symbol: z.string().nullable(),
  decimals: z.number().int(),
  coingecko_coin_id: z.string().nullable(),
  balance_raw: z.string().regex(/^\d+$/),
  // CoinGecko docs: balance is null when the token cannot be resolved; derive it from balance_raw.
  balance: decimalString.nullable(),
  price_usd: decimalString.nullable(),
  value_usd: decimalString.nullable(),
  h24_price_change_percentage: decimalString.nullable(),
  total_reserve_in_usd: decimalString.nullable(),
});

export const walletBalancesDto = z.object({
  data: z.object({
    attributes: z.object({
      wallet_address: z.string(),
      total_value_usd: decimalString,
      total_holdings: z.number().int(),
      balances: z.array(balanceDto),
    }),
  }),
});

/** One page of balances; the totals cover the whole wallet, holdings only this page. */
export type WalletBalancesPage = Omit<WalletBalances, "pagesFetched" | "truncated">;

export function toWalletBalancesPage(dto: z.infer<typeof walletBalancesDto>): WalletBalancesPage {
  const a = dto.data.attributes;
  return {
    walletAddress: a.wallet_address,
    totalValueUsd: a.total_value_usd,
    holdingCount: a.total_holdings,
    holdings: a.balances.map(toHolding),
  };
}

function toHolding(b: z.infer<typeof balanceDto>): Holding {
  return {
    network: b.network,
    tokenAddress: b.address,
    tokenType: b.token_type,
    name: b.name,
    symbol: b.symbol,
    decimals: b.decimals,
    coingeckoCoinId: b.coingecko_coin_id,
    balanceRaw: b.balance_raw,
    balance: b.balance ?? rawToAmount(b.balance_raw, b.decimals),
    priceUsd: b.price_usd,
    valueUsd: b.value_usd,
    priceChange24hPct: b.h24_price_change_percentage,
    totalReserveUsd: b.total_reserve_in_usd,
  };
}

const transferDto = z.object({
  id: z.string(),
  attributes: z.object({
    block_number: z.number().int(),
    tx_hash: z.string(),
    direction: z.enum(["in", "out"]),
    token_address: z.string(),
    amount_raw: z.string().regex(/^\d+$/),
    // CoinGecko docs: amount can be null; we then derive it from amount_raw and decimals.
    amount: decimalString.nullable(),
    block_timestamp: z.string(),
    from_address: z.string(),
    to_address: z.string(),
    name: z.string().nullable().optional(),
    symbol: z.string().nullable().optional(),
    decimals: z.number().int().nonnegative(),
  }),
});

export const walletTransfersDto = z.object({
  data: z.array(transferDto),
  meta: z.object({ next_cursor: z.string().nullable().optional() }).optional(),
});

export function toTransfers(dto: z.infer<typeof walletTransfersDto>): Transfer[] {
  return dto.data.map(toTransfer);
}

function toTransfer(t: z.infer<typeof transferDto>): Transfer {
  const a = t.attributes;
  return {
    id: t.id,
    txHash: a.tx_hash,
    blockNumber: a.block_number,
    blockTimestamp: a.block_timestamp,
    direction: a.direction,
    tokenAddress: a.token_address,
    name: a.name ?? null,
    symbol: a.symbol ?? null,
    decimals: a.decimals,
    amountRaw: a.amount_raw,
    amount: a.amount ?? rawToAmount(a.amount_raw, a.decimals),
    fromAddress: a.from_address,
    toAddress: a.to_address,
  };
}
