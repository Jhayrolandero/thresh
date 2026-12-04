import { describe, expect, it } from "vitest";

import { MAX_MEMO_BYTES, draftMemo, fitBytes } from "@/features/vote-drafts/domain/draft-memo";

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
