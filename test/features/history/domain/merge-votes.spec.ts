import { describe, expect, it } from "vitest";

import { mergeVotes } from "@/features/history/domain/merge-votes";
import type { VoteEntry } from "@/features/history/domain/vote-rows";

const vote = (draftId: string): VoteEntry => ({ draftId, transactionIndex: 1, signature: null, proposalPda: "pda", rule: null, memo: null, creator: null, createdAtMs: 1 });

describe("mergeVotes", () => {
  it("adds a page's new votes after the ones on screen", () => {
    expect(mergeVotes([vote("a")], [vote("b"), vote("c")]).map((v) => v.draftId)).toEqual(["a", "b", "c"]);
  });

  it("lists a draft id once, whether it repeats across pages or inside one page", () => {
    const merged = mergeVotes([vote("a"), vote("b")], [vote("b"), vote("c"), vote("c"), vote("a")]);
    expect(merged.map((v) => v.draftId)).toEqual(["a", "b", "c"]);
  });
});
