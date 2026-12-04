import { shortenAddress } from "@/features/treasury/domain/solana-address";

/** A watched treasury as the search sees it. */
export type SearchableTreasury = { label: string; address: string; href: string };

/** The watched treasury a search text names: its address (whole, or the start of it, or its short form), or part of its name. Names match case-insensitively; the first in the list wins. */
export function findWatched(treasuries: SearchableTreasury[], text: string): SearchableTreasury | undefined {
  const needle = text.trim().toLowerCase();
  if (!needle) return undefined;
  return (
    treasuries.find((t) => t.address.toLowerCase() === needle || shortenAddress(t.address).toLowerCase() === needle) ??
    treasuries.find((t) => t.address.toLowerCase().startsWith(needle)) ??
    treasuries.find((t) => t.label.toLowerCase().includes(needle))
  );
}
