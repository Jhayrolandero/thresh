import type { CoinMatch } from "@/features/treasury/domain/solana-token";

/** Search results looked at: CoinGecko lists the best-known coins first. */
const LOOKED_AT = 8;
/** Two coins with the same name or ticker are "the same question" when the second ranks within this many times the first's rank. */
const COMPARABLE_RANK_FACTOR = 4;

export type CoinPick =
  | { status: "found"; coin: CoinMatch }
  | { status: "ambiguous"; coins: CoinMatch[] }
  | { status: "not_found"; suggestions: CoinMatch[] };

/**
 * The coin a member named, from CoinGecko's search results. Only a coin whose ticker or name is
 * exactly what they wrote counts. Several such coins: the best-ranked wins when the next one is
 * far behind it (SOL is Solana, rank 7, not a rank-700 lookalike); close ranks, or no rank to
 * tell them apart, are ambiguous and the member is asked. None: the nearest results are offered.
 */
export function pickCoin(query: string, matches: readonly CoinMatch[]): CoinPick {
  const wanted = query.trim().toLowerCase();
  const looked = matches.slice(0, LOOKED_AT);
  const exact = looked.filter((c) => c.symbol.toLowerCase() === wanted || c.name.toLowerCase() === wanted);
  if (exact.length === 0) return { status: "not_found", suggestions: looked.slice(0, 3) };
  if (exact.length === 1) return { status: "found", coin: exact[0] };
  const ranked = exact.filter((c) => c.rank !== null).sort((a, b) => a.rank! - b.rank!);
  const [best, next] = ranked;
  // An unranked lookalike has no standing against a ranked coin.
  if (best && (!next || next.rank! > best.rank! * COMPARABLE_RANK_FACTOR)) return { status: "found", coin: best };
  return { status: "ambiguous", coins: exact.slice(0, 3) };
}
