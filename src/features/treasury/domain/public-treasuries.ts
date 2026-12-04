/**
 * The public treasuries Thresh suggests on the home page and the eval checks:
 * real, published addresses (docs/product/research/public-treasuries.md).
 * No figures live here: the numbers on the cards are read live.
 */
export type PublicTreasury = {
  id: string;
  name: string;
  /** Two letters for the avatar square. */
  initials: string;
  /** The address Thresh watches (a vault, which is a plain wallet on chain). */
  address: string;
  /** Fixed context shown beside the short address, when the board has one. */
  note?: string;
};

/** Jito Foundation liquidity-mining vault (Squads v4, mainnet). */
export const JITO_VAULT = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
/** Pyth operations wallet, vault 0 of a Squads v4 multisig (mainnet). */
export const PYTH_OPS_VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";

export const PUBLIC_TREASURIES: readonly PublicTreasury[] = [
  { id: "jito", name: "Jito Foundation", initials: "JF", address: JITO_VAULT },
  { id: "pyth", name: "Pyth operations", initials: "PY", address: PYTH_OPS_VAULT, note: "ops wallet" },
];

/** The published name of a known public treasury, or null. Names are our own labels: neither CoinGecko nor the chain has them. */
export function publicTreasuryName(address: string): string | null {
  return PUBLIC_TREASURIES.find((t) => t.address === address)?.name ?? null;
}
