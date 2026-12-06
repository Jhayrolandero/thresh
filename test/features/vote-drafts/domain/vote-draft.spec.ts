import { describe, expect, it } from "vitest";

import { PROPOSAL_STATUSES, isOpen, offersRedraft } from "@/features/vote-drafts/domain/vote-draft";

describe("offersRedraft", () => {
  it("only for a cancelled or rejected proposal that is the rule's latest", () => {
    for (const status of PROPOSAL_STATUSES) {
      expect(offersRedraft({ status, ruleId: "r1", isLatestForRule: true }), status).toBe(status === "Cancelled" || status === "Rejected");
    }
  });

  it("not for a proposal with no rule, an older one, or one that wasn't read", () => {
    expect(offersRedraft({ status: "Cancelled", ruleId: null, isLatestForRule: true })).toBe(false);
    expect(offersRedraft({ status: "Cancelled", ruleId: "r1", isLatestForRule: false })).toBe(false);
    expect(offersRedraft({ status: null, ruleId: "r1", isLatestForRule: true })).toBe(false);
  });

  it("agrees with isOpen: a proposal that offers a redraft never blocks drafting (no already_open)", () => {
    for (const status of PROPOSAL_STATUSES) if (offersRedraft({ status, ruleId: "r1", isLatestForRule: true })) expect(isOpen(status), status).toBe(false);
  });
});
