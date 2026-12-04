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

/** The tiles that sit in the grid; the news column sits beside "What Thresh noticed" and has no fixed size. */
export const GRID_TILE_IDS = TILE_IDS.filter((id) => id !== "news");

type TileSpec = {
  label: string;
  /** The line under the title. */
  description: (network: SolanaNetwork) => string;
  /** A long line under the title takes the full width of the tile instead of 78% of it. */
  wideDescription?: boolean;
  /** Grid placement: the skeleton and the tile take the same space, so nothing jumps. */
  className: string;
  /** Where the numbers come from, shown on the tile. */
  source: (network: SolanaNetwork) => string;
};

const balances = (network: SolanaNetwork) =>
  network === "mainnet" ? "CoinGecko · wallet balances" : "Solana RPC · CoinGecko prices";

export const TILE_SPECS: Record<TileId, TileSpec> = {
  "total-value": {
    label: "Total value",
    description: (n) => (n === "mainnet" ? "Wallet balances, priced by CoinGecko." : "Devnet balances, valued at mainnet prices."),
    className: "",
    source: balances,
  },
  "value-history": {
    label: "Value, last 30 days",
    description: () => "Our estimate: today’s holdings at past prices.",
    className: "sm:col-span-2",
    source: () => "CoinGecko · price history",
  },
  "stable-share": {
    label: "In dollars",
    description: () => "Stablecoins against everything else, by value.",
    className: "",
    source: balances,
  },
  "money-flow": {
    label: "Money flow",
    description: () => "Last 30 days, by day. SPL tokens only: native SOL transfers not included (CoinGecko doesn’t return them).",
    wideDescription: true,
    className: "",
    source: () => "CoinGecko · wallet transfers",
  },
  holdings: {
    label: "Holdings",
    description: () => "Share of the treasury by coin.",
    className: "sm:col-span-2 lg:col-span-1 lg:col-start-1 lg:row-span-2 lg:row-start-2",
    source: balances,
  },
  market: {
    label: "Market today",
    description: () => "Total crypto market cap over 24h, and the coins this treasury holds.",
    className: "",
    source: () => "CoinGecko · global, trending, prices",
  },
  "sell-cost": {
    label: "Cost to sell everything",
    description: (n) => (n === "mainnet" ? "From pool depth." : "From mainnet pool depth for the same coins."),
    className: "",
    source: () => "CoinGecko · token pools",
  },
  news: { label: "Latest news", description: () => "For coins this treasury holds.", className: "", source: () => "CoinGecko · news" },
};

/**
 * The grid every tile and skeleton sits in. From lg the three rows have fixed
 * heights, sized for the tallest content a tile can hold, so tiles streaming in never move the page. The e2e check
 * compares each tile with its skeleton and fails on overflow.
 */
export const TILE_GRID =
  "grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 auto-rows-[minmax(300px,auto)] lg:grid-rows-[368px_404px_360px]";
