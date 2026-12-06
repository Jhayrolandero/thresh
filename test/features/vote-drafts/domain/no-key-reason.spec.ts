import { describe, expect, it } from "vitest";

import { isChangeRefusal } from "@/features/agent/domain/change-refusals";
import { MAINNET_READ_ONLY_LINE, NO_KEY_LINE, noKeyReason } from "@/features/vote-drafts/domain/proposer-permission";

describe("noKeyReason", () => {
  it("is the no-key sentence on devnet, and keeps the mainnet read-only prefix on mainnet", () => {
    expect(noKeyReason("devnet")).toBe(NO_KEY_LINE);
    expect(noKeyReason("mainnet")).toBe(`${MAINNET_READ_ONLY_LINE}. ${NO_KEY_LINE}`);
  });

  it("is one of the refusals the tool trace may keep", () => {
    expect(isChangeRefusal(noKeyReason("devnet"))).toBe(true);
    expect(isChangeRefusal(noKeyReason("mainnet"))).toBe(true);
  });
});
