/** Which colour a piece of text takes (the design: green in, red out, orange for proposals). */
export type Tone = "up" | "down" | "accent" | "neutral" | "muted" | "dim";

export const HISTORY_FILTERS = [
  { id: "all", label: "All" },
  { id: "transfer", label: "Transfers" },
  { id: "vote", label: "Squads votes" },
] as const;
export type HistoryFilter = (typeof HISTORY_FILTERS)[number]["id"];

/** One line of the table, ready to draw. */
export type HistoryRow = {
  id: string;
  kind: "transfer" | "vote";
  icon: string;
  iconTone: Tone;
  title: string;
  titleTone: Tone;
  detail: string;
  amount: string;
  amountTone: Tone;
  address: string;
  timeMs: number;
  date: string;
  /** The transaction on Solana Explorer. */
  href: string;
};

export const matchesFilter = (row: HistoryRow, filter: HistoryFilter) => filter === "all" || row.kind === filter;
