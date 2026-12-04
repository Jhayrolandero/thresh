const BASE58_ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** True when the text is shaped like a Solana address: base58, 32-44 characters. Shape only; it does not check the chain. */
export function isSolanaAddress(text: string): boolean {
  return BASE58_ADDRESS.test(text);
}

/** "GAdn7T…ubdgEqbJA2" style label for tight spaces. Short input is returned unchanged. */
export function shortenAddress(address: string, edge = 4): string {
  if (address.length <= edge * 2 + 1) return address;
  return `${address.slice(0, edge)}…${address.slice(-edge)}`;
}
