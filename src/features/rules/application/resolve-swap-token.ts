import type { CoinGeckoClient } from "@/features/treasury/data/coingecko/coingecko-client";
import { WRAPPED_SOL_MINT } from "@/features/treasury/domain/coin-mints";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import type { SwapToken } from "../domain/check";

export type TokenLookup = Pick<CoinGeckoClient, "searchCoins" | "getSolanaToken" | "getSolanaTokenByMint">;
export type ResolvedToken = { ok: true; token: SwapToken } | { ok: false; reason: string };
/** Resolves the token a rule's action swaps into, from the member's words. */
export type TokenResolver = (text: string) => Promise<ResolvedToken>;

/** Tokens named without a lookup: SOL (Jupiter routes wrapped SOL and unwraps it in the vault) and the dollar stablecoins (coin-mints.ts). */
const KNOWN: Record<string, SwapToken> = {
  SOL: { symbol: "SOL", mint: WRAPPED_SOL_MINT, decimals: 9 },
  USDC: { symbol: "USDC", mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", decimals: 6 },
  USDT: { symbol: "USDT", mint: "Es9vMFrzaCERmJfrF4H2FYD4KCoNkY11McCe8BenwNYB", decimals: 6 },
  PYUSD: { symbol: "PYUSD", mint: "2b1kV6DkPAnxd5ixfnxCpjxmKwqjjaYmCZfHsFu24GXo", decimals: 6 },
};

/** Search results looked at: CoinGecko lists the best-known coins first. */
const CANDIDATES = 5;
const MAX_TEXT = 60;

const askAgain = "Name it more exactly (its full name), or paste its Solana mint address.";

/**
 * A token the member named (a ticker, a name or a mint address) as its Solana
 * mainnet mint, from CoinGecko: a mint address is looked up directly; a
 * ticker or name is searched, and only coins that match it exactly and have
 * a Solana token count. None: unknown. More than one: ambiguous. Either is
 * refused with a reason that asks the member to name it more exactly. Any
 * SPL token is allowed: whether Jupiter can route it is decided when a vote
 * is drafted (no route: a memo-only vote).
 */
export function createTokenResolver(lookup: TokenLookup): TokenResolver {
  return async (raw) => {
    const text = raw.trim().slice(0, MAX_TEXT);
    if (!text) return { ok: false, reason: `The rule doesn't say which token to swap into. ${askAgain}` };
    if (isSolanaAddress(text)) {
      const token = await lookup.getSolanaTokenByMint(text);
      return token ? { ok: true, token: { symbol: token.symbol, mint: token.mint, decimals: token.decimals } } : { ok: false, reason: "CoinGecko doesn't know a Solana token at that mint address." };
    }
    const known = KNOWN[text.toUpperCase()];
    if (known) return { ok: true, token: known };

    const wanted = text.toLowerCase();
    const matches = (await lookup.searchCoins(text)).filter((c) => c.symbol.toLowerCase() === wanted || c.name.toLowerCase() === wanted).slice(0, CANDIDATES);
    const found = (await Promise.all(matches.map((m) => lookup.getSolanaToken(m.coinId)))).filter((t) => t !== null);
    const byMint = [...new Map(found.map((t) => [t.mint, t])).values()];
    if (byMint.length === 0) return { ok: false, reason: `CoinGecko lists no Solana token called ${text}. ${askAgain}` };
    if (byMint.length > 1) {
      const names = byMint.slice(0, 3).map((t) => t.name).join(", ");
      return { ok: false, reason: `Several Solana tokens are called ${text} (${names}). ${askAgain}` };
    }
    const [token] = byMint;
    return { ok: true, token: { symbol: token.symbol, mint: token.mint, decimals: token.decimals } };
  };
}
