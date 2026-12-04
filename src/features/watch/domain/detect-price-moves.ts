import { SOURCE_PRICE, type AlertDraft, type PriceFacts } from "./alert";
import { pctSize, usd } from "./format-facts";
import { formatPct } from "@/features/rules/domain/format";

/** A held coin must be at least this share of the treasury to be worth an alert (our choice; to confirm). */
export const PRICE_MOVE_MIN_SHARE_PCT = 5;
/** And must have moved at least this much in 24 hours (our choice; to confirm). */
export const PRICE_MOVE_MIN_CHANGE_PCT = 10;
/** An alert is made per band of this many points, so 12% and then 21% are two alerts but 12% and 14% are one (our choice; to confirm). */
export const PRICE_MOVE_BUCKET_PCT = 10;

export type HeldCoin = {
  symbol: string;
  /** CoinGecko id, to look its news up; null when the coin has none. */
  coinId: string | null;
  sharePct: number;
  valueUsd: number;
  change24hPct: number | null;
};

export type PriceMove = { coin: HeldCoin; draft: AlertDraft };

/** The UTC day and band this move belongs to: its alert is made once per (coin, day, direction, band). */
export function priceMoveKey(treasuryId: string, symbol: string, changePct: number, now: Date): string {
  const band = Math.floor(Math.abs(changePct) / PRICE_MOVE_BUCKET_PCT) * PRICE_MOVE_BUCKET_PCT;
  return `${treasuryId}:price:${symbol}:${now.toISOString().slice(0, 10)}:${changePct < 0 ? "down" : "up"}${band}`;
}

/** Pure: held coins that moved enough, without their news (the caller adds headlines). */
export function detectPriceMoves(treasuryId: string, coins: HeldCoin[], now: Date): PriceMove[] {
  return coins
    .filter((c) => c.sharePct >= PRICE_MOVE_MIN_SHARE_PCT && c.change24hPct !== null && Math.abs(c.change24hPct) >= PRICE_MOVE_MIN_CHANGE_PCT)
    .map((coin) => {
      const change = coin.change24hPct as number;
      const facts: PriceFacts = {
        kind: "price_move",
        symbol: coin.symbol,
        direction: change < 0 ? "down" : "up",
        changePct: pctSize(change),
        windowHours: 24,
        sharePct: formatPct(coin.sharePct),
        valueUsd: usd(coin.valueUsd),
        headlines: [],
      };
      const draft: AlertDraft = {
        kind: "price_move",
        dedupeKey: priceMoveKey(treasuryId, coin.symbol, change, now),
        title: `${coin.symbol} is ${facts.direction} ${facts.changePct} in 24h.`,
        facts,
        source: SOURCE_PRICE,
        squadDraftId: null,
      };
      return { coin, draft };
    });
}
