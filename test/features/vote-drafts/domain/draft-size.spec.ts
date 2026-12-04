import { describe, expect, it } from "vitest";

import { FALLBACK_DRAFT_LAMPORTS, formatSol, sizeDraft } from "@/features/vote-drafts/domain/draft-size";

const SOL = 1_000_000_000;

describe("sizeDraft", () => {
  it("sizes a SOL share cap so the share lands at the cap", () => {
    // 10 SOL vault, SOL is 60% of the treasury, cap 40%: x = 10 * 0.2 / (0.6 * 0.6) = 5.5556 SOL.
    const size = sizeDraft({ coin: "SOL", sharePct: 60, limitPct: 40 }, 10 * SOL);
    expect(size).toEqual({ lamports: Math.ceil((10 * SOL * 0.2) / (0.6 * 0.6)), basis: "share_cap", capped: false });
    // Check: SOL worth 6 of 10 (in units where the vault's 10 SOL = 6), minus x, over the total minus x.
    const x = (size.lamports / (10 * SOL)) * 6;
    expect((6 - x) / (10 - x)).toBeLessThanOrEqual(0.4 + 1e-9);
  });

  it("holds a sized amount to 90% of the vault", () => {
    // A SOL-only treasury (100% SOL) can only get under a cap by emptying the vault: held to 90%.
    expect(sizeDraft({ coin: "sol", sharePct: 100, limitPct: 50 }, 10 * SOL)).toEqual({ lamports: 9 * SOL, basis: "share_cap", capped: true });
  });

  it("uses the fixed amount for a cap on another coin, or no cap", () => {
    expect(sizeDraft({ coin: "BONK", sharePct: 60, limitPct: 40 }, 10 * SOL)).toEqual({ lamports: FALLBACK_DRAFT_LAMPORTS, basis: "fixed", capped: false });
    expect(sizeDraft(null, 10 * SOL)).toEqual({ lamports: FALLBACK_DRAFT_LAMPORTS, basis: "fixed", capped: false });
  });

  it("uses the fixed amount when the share is not over the cap", () => {
    expect(sizeDraft({ coin: "SOL", sharePct: 30, limitPct: 40 }, 10 * SOL).basis).toBe("fixed");
  });

  it("holds the fixed amount to 90% of a small vault (the demo vault holds 0.01 SOL)", () => {
    expect(sizeDraft(null, 10_000_000)).toEqual({ lamports: 9_000_000, basis: "fixed", capped: true });
  });

  it("is zero for an empty vault", () => {
    expect(sizeDraft(null, 0).lamports).toBe(0);
    expect(sizeDraft({ coin: "SOL", sharePct: 60, limitPct: 40 }, 0).lamports).toBe(0);
  });
});

describe("formatSol", () => {
  it("drops trailing zeros", () => {
    expect(formatSol(9_000_000)).toBe("0.009 SOL");
    expect(formatSol(1_500_000_000)).toBe("1.5 SOL");
  });
});
