import { describe, expect, it } from "vitest";

import { MAX_MEMO_BYTES, draftMemo, fitBytes, isSwapMemo, memoOnlyMemo, swapMemo } from "@/features/vote-drafts/domain/draft-memo";

const bytes = (s: string) => new TextEncoder().encode(s).length;

describe("draftMemo", () => {
  it("says what broke", () => {
    expect(draftMemo("Keep SOL under 40% of the treasury", "SOL 55%")).toBe("Thresh draft: Keep SOL under 40% of the treasury broke: SOL 55%");
  });

  it("puts a multi-line rule on one line", () => {
    expect(draftMemo("Keep SOL\n  under 40%", "SOL 55%")).toBe("Thresh draft: Keep SOL under 40% broke: SOL 55%");
  });

  it("cuts a long rule to the byte budget, on a character boundary", () => {
    const memo = draftMemo("é".repeat(400), "SOL 55%");
    expect(bytes(memo)).toBeLessThanOrEqual(MAX_MEMO_BYTES);
    expect(memo.endsWith("…")).toBe(true);
    expect(memo).not.toContain("\uFFFD");
  });
});

describe("fitBytes", () => {
  it("leaves text within the budget alone", () => {
    expect(fitBytes("short", 10)).toBe("short");
  });

  it("never splits an emoji", () => {
    const out = fitBytes("ab😀😀😀", 9);
    expect(bytes(out)).toBeLessThanOrEqual(9);
    expect(out).toBe("ab😀…");
  });
});

describe("swapMemo", () => {
  const swap = { sell: "0.003762 SOL", receive: "0.24764 USDC", quotedAt: "2026-12-04 14:07 UTC" };

  it("says what broke, what the vote sells and when it was quoted (the memo of the real check draft, 2026-12-04)", () => {
    expect(swapMemo("Keep at least 30% in stablecoins", "20.1%", swap)).toBe(
      "Thresh draft: Keep at least 30% in stablecoins broke: 20.1%. Sells 0.003762 SOL for ~0.24764 USDC (Jupiter quote 2026-12-04 14:07 UTC).",
    );
  });

  it("cuts only the reason: the swap and its quote time stay whole", () => {
    const memo = swapMemo("é".repeat(400), "SOL 55%", swap);
    expect(bytes(memo)).toBeLessThanOrEqual(MAX_MEMO_BYTES);
    expect(memo.endsWith(". Sells 0.003762 SOL for ~0.24764 USDC (Jupiter quote 2026-12-04 14:07 UTC).")).toBe(true);
    expect(memo).toContain("…");
  });

  it("is told apart from a memo-only vote when read back from chain", () => {
    expect(isSwapMemo(swapMemo("r", "n", swap))).toBe(true);
    expect(isSwapMemo(memoOnlyMemo("r", "n", "Suggested: sell about $5 of SOL for USDC."))).toBe(false);
    expect(isSwapMemo(draftMemo("r", "n"))).toBe(false);
  });
});

describe("memoOnlyMemo", () => {
  it("adds the fix in words", () => {
    expect(memoOnlyMemo("Keep SOL under 40%", "SOL 55%", "Suggested: sell about $5 of SOL for USDC.")).toBe("Thresh draft: Keep SOL under 40% broke: SOL 55%. Suggested: sell about $5 of SOL for USDC.");
  });

  it("stays within the byte budget with a long rule and a long suggestion", () => {
    expect(bytes(memoOnlyMemo("ü".repeat(400), "SOL 55%", "x".repeat(600)))).toBeLessThanOrEqual(MAX_MEMO_BYTES);
  });
});
