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
  /** The Squads v4 multisig that owns the vault (its vault 0), so the Squad's members may edit it. */
  multisig: string;
  /** Fixed context shown beside the short address, when the board has one. */
  note?: string;
};

/** Jito Foundation liquidity-mining vault (Squads v4, mainnet). */
export const JITO_VAULT = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
/** Pyth operations wallet, vault 0 of a Squads v4 multisig (mainnet). */
export const PYTH_OPS_VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";

export const PUBLIC_TREASURIES: readonly PublicTreasury[] = [
  { id: "jito", name: "Jito Foundation", initials: "JF", address: JITO_VAULT, multisig: "AzYzZ7zjV6xGz1hnREFUA98f6LoTYzpDtYq8m8iGdP65" },
  { id: "pyth", name: "Pyth operations", initials: "PY", address: PYTH_OPS_VAULT, multisig: "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW", note: "ops wallet" },
];

/**
 * The multisig of a known public treasury's vault, or null. Pyth's vault has no recent Squads
 * transaction to trace it by (only Jupiter DCA fills, 2026-12-04), so the known link is how its
 * members get edit rights; it is still checked on chain (vault derivation and the multisig account).
 */
export function knownMultisigOf(address: string): string | null {
  return PUBLIC_TREASURIES.find((t) => t.address === address)?.multisig ?? null;
}

/** The published name of a known public treasury, or null. Names are our own labels: neither CoinGecko nor the chain has them. */
export function publicTreasuryName(address: string): string | null {
  return PUBLIC_TREASURIES.find((t) => t.address === address)?.name ?? null;
}
