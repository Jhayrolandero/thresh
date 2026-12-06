import { describe, expect, it } from "vitest";

import { cancelProgressLine, describeEffect, groupReasons, voteRights, votersOf, type VoteContext } from "@/features/vote-drafts/domain/vote-rights";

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
  proposal: { status: "Active", approvedBy: [], rejectedBy: [], cancelledBy: [] },
  ...over,
});

describe("voteRights", () => {
  it("a member with Vote and Execute may approve or reject an Active vote; execute waits for the threshold", () => {
    const rights = voteRights(ctx({ proposal: { status: "Active", approvedBy: [OTHER], rejectedBy: [], cancelledBy: [] } }));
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
    const rights = voteRights(ctx({ wallet: PROPOSER, proposal: { status: "Approved", approvedBy: [VOTER, OTHER], rejectedBy: [], cancelledBy: [] } }));
    expect(rights.approve).toMatchObject({ allowed: false, reason: expect.stringContaining("without Vote permission") });
    expect(rights.reject).toMatchObject({ allowed: false, reason: expect.stringContaining("without Vote permission") });
    expect(rights.execute).toMatchObject({ allowed: false, reason: expect.stringContaining("without Execute permission") });
  });

  it("Vote without Execute: may vote, not execute; Execute without Vote: may execute an Approved vote, not vote", () => {
    const approved = { status: "Approved" as const, approvedBy: [VOTER, OTHER], rejectedBy: [], cancelledBy: [] };
    expect(voteRights(ctx({ wallet: OTHER, proposal: approved })).execute).toMatchObject({ allowed: false, reason: expect.stringContaining("without Execute permission") });
    const executor = voteRights(ctx({ wallet: EXECUTOR, proposal: approved }));
    expect(executor.execute).toEqual({ allowed: true });
    expect(executor.approve).toMatchObject({ allowed: false, reason: expect.stringContaining("without Vote permission") });
  });

  it("each vote counts once: no second approval or rejection by the same wallet", () => {
    expect(voteRights(ctx({ proposal: { status: "Active", approvedBy: [VOTER], rejectedBy: [], cancelledBy: [] } })).approve).toEqual({ allowed: false, reason: "You already approved." });
    expect(voteRights(ctx({ proposal: { status: "Active", approvedBy: [], rejectedBy: [VOTER], cancelledBy: [] } })).reject).toEqual({ allowed: false, reason: "You already rejected." });
  });

  it("at 2 of 2, a member who approved can neither approve nor reject again", () => {
    const approved = { status: "Approved" as const, approvedBy: [VOTER, OTHER], rejectedBy: [], cancelledBy: [] };
    const rights = voteRights(ctx({ proposal: approved }));
    expect(rights.approve).toEqual({ allowed: false, reason: "You already approved." });
    expect(rights.reject).toEqual({ allowed: false, reason: "Voting is closed: the proposal is Approved." });
  });

  it("approve and reject are refused whenever the proposal isn't Active", () => {
    for (const status of ["Draft", "Rejected", "Approved", "Executing", "Executed", "Cancelled"] as const) {
      const rights = voteRights(ctx({ proposal: { status, approvedBy: [], rejectedBy: [], cancelledBy: [] } }));
      expect(rights.approve, status).toEqual({ allowed: false, reason: `Voting is closed: the proposal is ${status}.` });
      expect(rights.reject, status).toEqual({ allowed: false, reason: `Voting is closed: the proposal is ${status}.` });
    }
  });

  it("voting is closed once the proposal is not Active, and on a stale vote", () => {
    const executed = voteRights(ctx({ proposal: { status: "Executed", approvedBy: [OTHER], rejectedBy: [], cancelledBy: [] } }));
    expect(executed.approve).toEqual({ allowed: false, reason: "Voting is closed: the proposal is Executed." });
    expect(executed.execute).toEqual({ allowed: false, reason: "This vote was already executed." });
    expect(voteRights(ctx({ proposal: { status: "Rejected", approvedBy: [], rejectedBy: [VOTER, OTHER], cancelledBy: [] } })).execute).toMatchObject({ allowed: false, reason: expect.stringContaining("Rejected") });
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

describe("voteRights: cancel", () => {
  const proposal = (status: "Active" | "Approved" | "Cancelled" | "Executed" | "Rejected", cancelledBy: string[] = []) => ({ status, approvedBy: [VOTER, OTHER], rejectedBy: [], cancelledBy });

  it("a member with Vote permission may cancel an Approved proposal", () => {
    expect(voteRights(ctx({ proposal: proposal("Approved") })).cancel).toEqual({ allowed: true });
  });

  it("only while Approved: each other status says why", () => {
    expect(voteRights(ctx({ proposal: proposal("Active") })).cancel).toEqual({ allowed: false, reason: "Only an approved proposal can be cancelled (it is Active)." });
    expect(voteRights(ctx({ proposal: proposal("Rejected") })).cancel).toMatchObject({ allowed: false, reason: expect.stringContaining("Rejected") });
    expect(voteRights(ctx({ proposal: proposal("Cancelled", [VOTER, OTHER]) })).cancel).toEqual({ allowed: false, reason: "This proposal was already cancelled." });
    expect(voteRights(ctx({ proposal: proposal("Executed") })).cancel).toMatchObject({ allowed: false, reason: expect.stringContaining("already executed") });
  });

  it("once per member, and not without Vote permission", () => {
    expect(voteRights(ctx({ proposal: proposal("Approved", [VOTER]) })).cancel).toEqual({ allowed: false, reason: "You already cancelled this proposal." });
    expect(voteRights(ctx({ wallet: EXECUTOR, proposal: proposal("Approved") })).cancel).toMatchObject({ allowed: false, reason: expect.stringContaining("without Vote permission") });
    expect(voteRights(ctx({ wallet: PROPOSER, proposal: proposal("Approved") })).cancel).toMatchObject({ allowed: false, reason: expect.stringContaining("without Vote permission") });
  });

  it("a stale Approved proposal can still be cancelled (Squads allows it)", () => {
    expect(voteRights(ctx({ staleTransactionIndex: 12, proposal: proposal("Approved") })).cancel).toEqual({ allowed: true });
  });

  it("another member's cancel doesn't stop this one; progress reads against the threshold", () => {
    expect(voteRights(ctx({ proposal: proposal("Approved", [OTHER]) })).cancel).toEqual({ allowed: true });
    expect(cancelProgressLine(proposal("Approved", [OTHER]), 2)).toBe("1 of 2 cancelled");
    expect(cancelProgressLine(proposal("Cancelled", [VOTER, OTHER]), 2)).toBe("2 of 2 cancelled");
    expect(cancelProgressLine(proposal("Approved"), 2)).toBeNull();
    expect(cancelProgressLine(null, 2)).toBeNull();
  });

  it("groupReasons lists each reason once, with the actions it covers", () => {
    const rights = voteRights(ctx({ proposal: proposal("Approved", [VOTER]) }));
    expect(groupReasons(rights)).toEqual([
      { actions: ["approve"], reason: "You already approved." },
      { actions: ["reject"], reason: "Voting is closed: the proposal is Approved." },
      { actions: ["cancel"], reason: "You already cancelled this proposal." },
    ]);
    const closed = voteRights(ctx({ wallet: OTHER, proposal: { status: "Executed", approvedBy: [VOTER], rejectedBy: [], cancelledBy: [] } }));
    expect(groupReasons(closed).find((g) => g.actions.includes("approve"))).toEqual({ actions: ["approve", "reject"], reason: "Voting is closed: the proposal is Executed." });
    expect(groupReasons(voteRights(ctx({ wallet: null })))).toEqual([{ actions: ["approve", "reject", "execute", "cancel"], reason: "Log in with a member wallet to vote." }]);
  });
});

describe("votersOf", () => {
  it("counts the members with Vote permission (bit 2), not the proposers", () => {
    expect(votersOf([{ key: PROPOSER, permissions: 1 }, { key: VOTER, permissions: 7 }, { key: OTHER, permissions: 2 }, { key: EXECUTOR, permissions: 4 }])).toBe(2);
    expect(votersOf([])).toBe(0);
  });
});
