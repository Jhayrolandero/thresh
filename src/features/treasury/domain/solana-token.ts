/** A coin CoinGecko's search found for a name or ticker. */
export type CoinMatch = { coinId: string; symbol: string; name: string; rank: number | null };

/** A coin's token on Solana: its mint and decimals (CoinGecko detail_platforms.solana). */
export type SolanaToken = { coinId: string; symbol: string; name: string; mint: string; decimals: number };
