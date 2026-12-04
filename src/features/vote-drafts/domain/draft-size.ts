import type { ShareCapFact } from "./broken-rule";

export const LAMPORTS_PER_SOL = 1_000_000_000;
/** The stand-in amount when the rule gives no size: 0.01 SOL, as in the devnet spike (our choice). */
export const FALLBACK_DRAFT_LAMPORTS = 10_000_000;
/** A draft never moves more than this share of the vault's SOL (brief, 2026-12-04). */
export const MAX_VAULT_SHARE = 0.9;

export type DraftSize = {
  lamports: number;
  /** "share_cap": sized to bring SOL back under the rule's cap; "fixed": the fallback amount. */
  basis: "share_cap" | "fixed";
  /** True when the 90% ceiling cut the amount down. */
  capped: boolean;
};

/**
 * How much SOL the stand-in transfer moves out of the vault. Only a SOL share
 * cap can be sized: moving x out of a treasury worth T with SOL worth c gives
 * a share of (c - x) / (T - x), which is at the cap L when
 * x = c (s - L) / (s (1 - L)), with s = c / T. The vault's lamports stand for
 * c, so no price is needed. Rounded up so the share lands at or under the cap,
 * then held to 90% of the vault. Anything else uses the fixed amount (also
 * held to 90%). Zero means the vault has nothing to move.
 */
export function sizeDraft(shareCap: ShareCapFact | null, vaultLamports: number): DraftSize {
  const ceiling = Math.floor(Math.max(0, vaultLamports) * MAX_VAULT_SHARE);
  const sized = shareCapLamports(shareCap, vaultLamports);
  const wanted = sized ?? FALLBACK_DRAFT_LAMPORTS;
  return { lamports: Math.min(wanted, ceiling), basis: sized === null ? "fixed" : "share_cap", capped: wanted > ceiling };
}

function shareCapLamports(fact: ShareCapFact | null, vaultLamports: number): number | null {
  if (!fact || fact.coin.toUpperCase() !== "SOL") return null;
  const s = fact.sharePct / 100;
  const l = fact.limitPct / 100;
  if (!(s > l) || !(l >= 0) || !(l < 1) || !(s <= 1) || vaultLamports <= 0) return null;
  return Math.ceil((vaultLamports * (s - l)) / (s * (1 - l)));
}

/** "0.0123 SOL": lamports as SOL, trailing zeros dropped. */
export function formatSol(lamports: number): string {
  return `${Number((lamports / LAMPORTS_PER_SOL).toFixed(9))} SOL`;
}
