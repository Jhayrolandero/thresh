import { describe, expect, it } from "vitest";

import { PROPOSAL_STATUSES, isOpen, offersRedraft, withCreateOpen } from "@/features/vote-drafts/domain/vote-draft";

describe("offersRedraft", () => {
  it("only for a cancelled or rejected proposal that is the rule's latest", () => {
    for (const status of PROPOSAL_STATUSES) {
      expect(offersRedraft({ status, ruleId: "r1", isLatestForRule: true, network: "mainnet" }), status).toBe(status === "Cancelled" || status === "Rejected");
    }
  });

  it("not for a proposal with no rule, an older one, or one that wasn't read", () => {
    expect(offersRedraft({ status: "Cancelled", ruleId: null, isLatestForRule: true, network: "mainnet" })).toBe(false);
    expect(offersRedraft({ status: "Cancelled", ruleId: "r1", isLatestForRule: false, network: "mainnet" })).toBe(false);
    expect(offersRedraft({ status: null, ruleId: "r1", isLatestForRule: true, network: "mainnet" })).toBe(false);
  });

  it("never on devnet: drafting is mainnet only", () => {
    expect(offersRedraft({ status: "Cancelled", ruleId: "r1", isLatestForRule: true, network: "devnet" })).toBe(false);
    expect(offersRedraft({ status: "Rejected", ruleId: "r1", isLatestForRule: true, network: "devnet" })).toBe(false);
  });

  it("agrees with isOpen: a proposal that offers a redraft never blocks drafting (no already_open)", () => {
    for (const status of PROPOSAL_STATUSES) if (offersRedraft({ status, ruleId: "r1", isLatestForRule: true, network: "mainnet" })) expect(isOpen(status), status).toBe(false);
  });
});

describe("withCreateOpen", () => {
  it("adds ?create=1 to a mainnet suggestion page, and &create=1 after a network query", () => {
    expect(withCreateOpen("/t/VAULT/votes/abc")).toBe("/t/VAULT/votes/abc?create=1");
    expect(withCreateOpen("/t/VAULT/votes/abc?network=devnet")).toBe("/t/VAULT/votes/abc?network=devnet&create=1");
  });
});
