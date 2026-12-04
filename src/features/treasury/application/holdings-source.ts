import { rawToAmount } from "../data/coingecko/decimal";
import type { CoinGeckoClient } from "../data/coingecko/coingecko-client";
import type { RpcTokenBalance, SolanaRpc } from "../data/solana/solana-rpc";
import { DEVNET_COINS, NATIVE_SOL_ADDRESS } from "../domain/coin-mints";
import type { Holding } from "../domain/holding";
import type { CoinPrice } from "../domain/price";
import type { SolanaNetwork } from "../domain/solana-account";

/** What the dashboard knows a treasury holds, whichever network it came from. */
export type HoldingsSnapshot = {
  holdings: Holding[];
  totalValueUsd: number;
  /** Holdings counted for the whole wallet; holdings.length is lower when truncated. */
  holdingCount: number;
  truncated: boolean;
};

/** Balance pages read per wallet (100 holdings each): totals come from the first page. */
export const BALANCE_PAGE_CAP = 3;

export type HoldingsDeps = {
  coingecko: Pick<CoinGeckoClient, "getWalletBalances" | "getSimplePrices">;
  solana: Pick<SolanaRpc, "getBalance" | "getTokenBalances">;
};

/**
 * Mainnet: CoinGecko wallet balances, already priced. Devnet: balances from
 * the Solana RPC, priced by CoinGecko at the mainnet price of the matching coin.
 */
export async function loadHoldings(deps: HoldingsDeps, address: string, network: SolanaNetwork): Promise<HoldingsSnapshot> {
  if (network === "mainnet") {
    const balances = await deps.coingecko.getWalletBalances(address, { maxPages: BALANCE_PAGE_CAP });
    const { holdings, totalValueUsd, holdingCount, truncated } = balances;
    return { holdings, totalValueUsd, holdingCount, truncated };
  }
  const [lamports, tokens] = await Promise.all([deps.solana.getBalance(address), deps.solana.getTokenBalances(address)]);
  const coinIds = new Set<string>();
  if (lamports > 0) coinIds.add(DEVNET_COINS[NATIVE_SOL_ADDRESS].coinId);
  for (const t of tokens) if (DEVNET_COINS[t.mint]) coinIds.add(DEVNET_COINS[t.mint].coinId);
  const prices = await deps.coingecko.getSimplePrices([...coinIds]);
  return devnetHoldings(lamports, tokens, prices);
}

const LAMPORT_DECIMALS = 9;

/** Pure: devnet balances and the prices found become holdings. Mints we cannot match stay unpriced. */
export function devnetHoldings(lamports: number, tokens: RpcTokenBalance[], prices: CoinPrice[]): HoldingsSnapshot {
  const priceOf = new Map(prices.map((p) => [p.coinId, p]));
  const holdings: Holding[] = [];

  if (lamports > 0) {
    holdings.push(
      toHolding({
        tokenAddress: NATIVE_SOL_ADDRESS,
        tokenType: "native",
        amountRaw: String(lamports),
        decimals: LAMPORT_DECIMALS,
        coinId: DEVNET_COINS[NATIVE_SOL_ADDRESS].coinId,
        known: DEVNET_COINS[NATIVE_SOL_ADDRESS],
        price: priceOf.get(DEVNET_COINS[NATIVE_SOL_ADDRESS].coinId),
      }),
    );
  }
  for (const t of tokens) {
    const known = DEVNET_COINS[t.mint];
    holdings.push(
      toHolding({
        tokenAddress: t.mint,
        tokenType: "spl",
        amountRaw: t.amountRaw,
        decimals: t.decimals,
        coinId: known?.coinId ?? null,
        known,
        price: known ? priceOf.get(known.coinId) : undefined,
      }),
    );
  }

  return {
    holdings,
    totalValueUsd: holdings.reduce((sum, h) => sum + (h.valueUsd ?? 0), 0),
    holdingCount: holdings.length,
    truncated: false,
  };
}

function toHolding(input: {
  tokenAddress: string;
  tokenType: string;
  amountRaw: string;
  decimals: number;
  coinId: string | null;
  known: { symbol: string; name: string } | undefined;
  price: CoinPrice | undefined;
}): Holding {
  const balance = rawToAmount(input.amountRaw, input.decimals);
  return {
    network: "solana",
    tokenAddress: input.tokenAddress,
    tokenType: input.tokenType,
    name: input.known?.name ?? null,
    symbol: input.known?.symbol ?? null,
    decimals: input.decimals,
    coingeckoCoinId: input.coinId,
    balanceRaw: input.amountRaw,
    balance,
    priceUsd: input.price?.usd ?? null,
    valueUsd: input.price ? balance * input.price.usd : null,
    priceChange24hPct: input.price?.change24hPct ?? null,
    totalReserveUsd: null,
  };
}
