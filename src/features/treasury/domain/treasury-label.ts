import { publicTreasuryName } from "./public-treasuries";
import { shortenAddress } from "./solana-address";

export const LABEL_MAX = 60;

/** A treasury's name as typed: trimmed, 1 to 60 characters. Null when it is not a usable name. */
export function parseLabel(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const label = raw.trim();
  return label.length >= 1 && label.length <= LABEL_MAX ? label : null;
}

/** What an unknown address is called until its watcher renames it. */
export const fallbackLabel = (address: string) => `Treasury ${shortenAddress(address)}`;

/** What a treasury is called wherever it is shown: its label, else the fallback. */
export const treasuryLabel = (treasury: { label: string | null; address: string }) => treasury.label ?? fallbackLabel(treasury.address);

/** The label a treasury gets when it is first watched: its public name when it is a known one, else the fallback. */
export const defaultLabel = (address: string) => publicTreasuryName(address) ?? fallbackLabel(address);
