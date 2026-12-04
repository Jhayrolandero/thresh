import { decodeBase58 } from "./base58";
import { isSolanaAddress } from "./solana-address";

/** Most addresses we look at in one message; more is almost surely not "which treasury should I watch". */
export const MAX_CANDIDATES = 3;

export type AddressCandidate = {
  address: string;
  /** "squads_link" when the address came from an app.squads.so URL path. */
  source: "text" | "squads_link";
};

// Whole base58 runs only, so an 88-character signature never yields a 44-character slice.
const BASE58_RUN = /[1-9A-HJ-NP-Za-km-z]+/g;
const SQUADS_LINK = /\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)*squads\.so\/[^\s]*/gi;

/** True when the text is base58 of exactly 32 bytes: the shape of every Solana address. */
export function isAddressBytes(text: string): boolean {
  if (!isSolanaAddress(text)) return false;
  return decodeBase58(text)?.length === 32;
}

/**
 * Pulls Solana address candidates out of free text, in order of appearance,
 * without duplicates. Addresses inside an app.squads.so link are tagged as
 * such. Pure: no network, so it says nothing about what the address is.
 */
export function extractCandidates(text: string): AddressCandidate[] {
  const found = new Map<string, AddressCandidate>();
  const add = (address: string, source: AddressCandidate["source"]) => {
    if (!found.has(address) && isAddressBytes(address)) found.set(address, { address, source });
  };

  const links = [...text.matchAll(SQUADS_LINK)].map((m) => ({ start: m.index, end: m.index + m[0].length }));
  for (const match of text.matchAll(BASE58_RUN)) {
    const inLink = links.some((link) => match.index >= link.start && match.index < link.end);
    add(match[0], inLink ? "squads_link" : "text");
  }
  return [...found.values()].slice(0, MAX_CANDIDATES);
}
