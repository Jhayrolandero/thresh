import { describe, expect, it } from "vitest";

import { isChangeRefusal } from "@/features/agent/domain/change-refusals";
import { MAINNET_ONLY_LINE } from "@/features/vote-drafts/domain/vote-suggestion";

describe("MAINNET_ONLY_LINE", () => {
  it("says drafting is mainnet only", () => {
    expect(MAINNET_ONLY_LINE).toBe("Thresh drafts votes on mainnet only.");
  });

  it("is one of the refusals the tool trace may keep", () => {
    expect(isChangeRefusal(MAINNET_ONLY_LINE)).toBe(true);
  });
});
