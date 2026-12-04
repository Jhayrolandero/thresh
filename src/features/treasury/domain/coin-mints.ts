import type { SolanaNetwork } from "./solana-account";

/** CoinGecko reports native SOL under the system program id. */
export const NATIVE_SOL_ADDRESS = "11111111111111111111111111111111";
/** Wrapped SOL: the mint DEX pools list for SOL. */
export const WRAPPED_SOL_MINT = "So11111111111111111111111111111111111111112";

/**
 * Dollar stablecoins by mint. Mainnet mints are CoinGecko's own Solana
 * contract addresses for usd-coin, tether and paypal-usd (checked live,
 * 2026-12-04). Devnet has one: the devnet USDC mint.
 */
export const STABLECOIN_MINTS: Record<SolanaNetwork, ReadonlySet<string>> = {
  mainnet: new Set([
    "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", // USDC
    "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", // USDT
    "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", // PYUSD
  ]),
  devnet: new Set(["4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU"]),
};

/** CoinGecko coin id of each mainnet stablecoin mint, to price one that is no longer held. */
export const STABLECOIN_COIN_IDS: Record<string, string> = {
  EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v: "usd-coin",
  Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB: "tether",
  "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo": "paypal-usd",
};

export function isStablecoin(network: SolanaNetwork, tokenAddress: string): boolean {
  return STABLECOIN_MINTS[network].has(tokenAddress);
}

export type KnownCoin = { coinId: string; symbol: string; name: string };

/**
 * Devnet mints we value at mainnet prices, matched to their mainnet coin
 * (networks decision, 2026-12-04). Any other devnet mint is shown unpriced.
 */
export const DEVNET_COINS: Record<string, KnownCoin> = {
  [NATIVE_SOL_ADDRESS]: { coinId: "solana", symbol: "SOL", name: "Solana" },
  "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU": { coinId: "usd-coin", symbol: "USDC", name: "USD Coin" },
};
