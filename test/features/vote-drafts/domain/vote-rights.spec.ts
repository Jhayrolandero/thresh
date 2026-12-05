import { describe, expect, it } from "vitest";

import { describeEffect, voteRights, type VoteContext } from "@/features/vote-drafts/domain/vote-rights";

const VOTER = "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q";
const OTHER = "HqoEs6JbYH3sceAjozpvKWdotR1PkGQ8poVWRN8FbMW7";
const PROPOSER = "4Bdm9XBxe9RJqEUdskBuhvEuH9nmHd4oZedh3oKYwucg";
const EXECUTOR = "JBR3bzmqRQWJp3upZ77KqcSbNAxtnvQ45fmxL6nc8fiC";

const ctx = (over: Partial<VoteContext> = {}): VoteContext => ({
  wallet: VOTER,
  members: [
    { key: PROPOSER, permissions: 1 },
    { key: VOTER, permissions: 7 },
    { key: OTHER, permissions: 2 },
    { key: EXECUTOR, permissions: 4 },
  ],
  threshold: 2,
  transactionIndex: 12,
  staleTransactionIndex: 0,
  proposal: { status: "Active", approvedBy: [], rejectedBy: [] },
  ...over,
});

describe("voteRights", () => {
  it("a member with Vote and Execute may approve or reject an Active vote; execute waits for the threshold", () => {
    const rights = voteRights(ctx({ proposal: { status: "Active", approvedBy: [OTHER], rejectedBy: [] } }));
    expect(rights.approve).toEqual({ allowed: true });
    expect(rights.reject).toEqual({ allowed: true });
    expect(rights.execute).toEqual({ allowed: false, reason: "It can be executed once 2 members approve (1 so far)." });
  });

  it("logged out: every action asks for a member wallet", () => {
    const rights = voteRights(ctx({ wallet: null }));
    for (const right of Object.values(rights)) expect(right).toEqual({ allowed: false, reason: "Log in with a member wallet to vote." });
  });

  it("a wallet that isn't a member can do nothing", () => {
    const rights = voteRights(ctx({ wallet: "11111111111111111111111111111112" }));
    expect(rights.approve).toMatchObject({ allowed: false, reason: expect.stringContaining("isn't a member") });
    expect(rights.execute).toMatchObject({ allowed: false });
  });

  it("Thresh's own propose-only key can neither vote nor execute", () => {
    const rights = voteRights(ctx({ wallet: PROPOSER, proposal: { status: "Approved", approvedBy: [VOTER, OTHER], rejectedBy: [] } }));
    expect(rights.approve).toMatchObject({ allowed: false, reason: expect.stringContaining("without Vote permission") });
    expect(rights.reject).toMatchObject({ allowed: false, reason: expect.stringContaining("without Vote permission") });
    expect(rights.execute).toMatchObject({ allowed: false, reason: expect.stringContaining("without Execute permission") });
  });

  it("Vote without Execute: may vote, not execute; Execute without Vote: may execute an Approved vote, not vote", () => {
    const approved = { status: "Approved" as const, approvedBy: [VOTER, OTHER], rejectedBy: [] };
    expect(voteRights(ctx({ wallet: OTHER, proposal: approved })).execute).toMatchObject({ allowed: false, reason: expect.stringContaining("without Execute permission") });
    const executor = voteRights(ctx({ wallet: EXECUTOR, proposal: approved }));
    expect(executor.execute).toEqual({ allowed: true });
    expect(executor.approve).toMatchObject({ allowed: false, reason: expect.stringContaining("without Vote permission") });
  });

  it("each vote counts once: no second approval or rejection by the same wallet", () => {
    expect(voteRights(ctx({ proposal: { status: "Active", approvedBy: [VOTER], rejectedBy: [] } })).approve).toEqual({ allowed: false, reason: "This wallet already approved this vote." });
    expect(voteRights(ctx({ proposal: { status: "Active", approvedBy: [], rejectedBy: [VOTER] } })).reject).toEqual({ allowed: false, reason: "This wallet already rejected this vote." });
  });

  it("voting is closed once the proposal is not Active, and on a stale vote", () => {
    const executed = voteRights(ctx({ proposal: { status: "Executed", approvedBy: [VOTER, OTHER], rejectedBy: [] } }));
    expect(executed.approve).toEqual({ allowed: false, reason: "Voting is closed: the proposal is Executed." });
    expect(executed.execute).toEqual({ allowed: false, reason: "This vote was already executed." });
    expect(voteRights(ctx({ proposal: { status: "Rejected", approvedBy: [], rejectedBy: [VOTER, OTHER] } })).execute).toMatchObject({ allowed: false, reason: expect.stringContaining("Rejected") });
    expect(voteRights(ctx({ staleTransactionIndex: 12 })).approve).toMatchObject({ allowed: false, reason: expect.stringContaining("settings changed") });
  });

  it("no proposal on chain: nothing to vote on", () => {
    expect(voteRights(ctx({ proposal: null })).approve).toMatchObject({ allowed: false, reason: expect.stringContaining("isn't on chain") });
  });
});

describe("describeEffect", () => {
  const short = (a: string) => `${a.slice(0, 4)}…${a.slice(-4)}`;
  it("a swap memo: sell X for ~Y with the Jupiter quote time", () => {
    const memo = "Thresh draft: Keep at least 30% in stablecoins broke: 20.1%. Sells 0.003762 SOL for ~0.24764 USDC (Jupiter quote 2026-12-04 14:07 UTC).";
    expect(describeEffect({ transfers: [], memo, otherInstructions: 4 }, short)).toBe("Swap inside the vault: sell 0.003762 SOL for ~0.24764 USDC (Jupiter quote 2026-12-04 14:07 UTC)");
  });
  it("a devnet stand-in transfer, a memo-only vote, and an unreadable one", () => {
    expect(describeEffect({ transfers: [{ lamports: 9_000_000, to: OTHER }], memo: "Thresh draft: x broke: y", otherInstructions: 0 }, short)).toBe("Send 0.009 SOL out of the vault to HqoE…bMW7");
    expect(describeEffect({ transfers: [], memo: "Thresh draft: x broke: y. Suggested: sell SOL.", otherInstructions: 0 }, short)).toBe("Memo-only vote: executing it moves nothing");
    expect(describeEffect(null, short)).toBe("The vault transaction couldn't be read.");
  });
});
