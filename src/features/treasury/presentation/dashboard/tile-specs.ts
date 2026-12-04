import {
  ArrowUpRightIcon,
  LayoutGridIcon,
  NewspaperIcon,
  ShieldCheckIcon,
  TrendingDownIcon,
  TrendingUpIcon,
  WalletIcon,
  ZapIcon,
  type LucideIcon,
} from "lucide-react";

import type { SolanaNetwork } from "../../domain/solana-account";

export const TILE_IDS = [
  "total-value",
  "value-history",
  "stable-share",
  "money-flow",
  "holdings",
  "market",
  "sell-cost",
  "news",
] as const;
export type TileId = (typeof TILE_IDS)[number];

type TileSpec = {
  label: string;
  icon: LucideIcon;
  /** Grid placement: the skeleton and the tile take the same space, so nothing jumps. */
  className: string;
  /** Where the numbers come from, shown on the tile. */
  source: (network: SolanaNetwork) => string;
};

const balances = (network: SolanaNetwork) =>
  network === "mainnet" ? "CoinGecko · wallet balances" : "Solana RPC · CoinGecko prices";

export const TILE_SPECS: Record<TileId, TileSpec> = {
  "total-value": { label: "Total value", icon: WalletIcon, className: "sm:col-span-2", source: balances },
  "value-history": {
    label: "Value, last 30 days",
    icon: TrendingUpIcon,
    className: "sm:col-span-2",
    source: () => "CoinGecko · price history",
  },
  "stable-share": { label: "In dollars", icon: ShieldCheckIcon, className: "", source: balances },
  "money-flow": {
    label: "Money flow · 30 days",
    icon: ArrowUpRightIcon,
    className: "",
    source: () => "CoinGecko · wallet transfers",
  },
  holdings: { label: "Holdings", icon: LayoutGridIcon, className: "sm:col-span-2 lg:col-start-1 lg:row-span-2 lg:row-start-2", source: balances },
  market: { label: "Market today", icon: ZapIcon, className: "", source: () => "CoinGecko · market, trending" },
  "sell-cost": { label: "Cost to sell everything", icon: TrendingDownIcon, className: "", source: () => "CoinGecko · token pools" },
  news: { label: "Latest news", icon: NewspaperIcon, className: "sm:col-span-2 lg:col-span-4", source: () => "CoinGecko · news" },
};

/**
 * The grid every tile and skeleton sits in. From lg the four rows have fixed
 * heights, sized for the tallest content a tile can hold (pills wrapping on a
 * devnet treasury), so tiles streaming in never move the page. The e2e check
 * compares each tile with its skeleton and fails on overflow.
 */
export const TILE_GRID =
  "grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4 auto-rows-[minmax(200px,auto)] lg:grid-rows-[305px_250px_230px_210px]";
