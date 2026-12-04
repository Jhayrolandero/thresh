import { CoinGeckoError, CoinGeckoHttpError, CoinGeckoRateLimitError, CoinGeckoShapeError } from "../data/coingecko/errors";
import { SolanaRpcError, SolanaRpcRateLimitError } from "../data/solana/errors";

/**
 * A line a member can read for a source that failed. Fixed wording per kind of
 * failure: never the error's own text, which names request paths.
 */
export function describeFailure(error: unknown): string {
  if (error instanceof CoinGeckoRateLimitError) return "CoinGecko is rate limiting us right now. Try again in a minute.";
  if (error instanceof CoinGeckoShapeError) return "CoinGecko answered in a form we did not expect.";
  if (error instanceof CoinGeckoHttpError) return `CoinGecko answered with an error (HTTP ${error.status}).`;
  if (error instanceof CoinGeckoError) return "We could not reach CoinGecko.";
  if (error instanceof SolanaRpcRateLimitError) return "The Solana RPC is rate limiting us right now. Try again in a minute.";
  if (error instanceof SolanaRpcError) return "The Solana RPC did not answer.";
  return "This could not be loaded.";
}
