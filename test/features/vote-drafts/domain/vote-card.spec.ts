import { describe, expect, it } from "vitest";

import {
  OLDER_READING_POINTS,
  REFUNDS_OFF_LINE,
  STATE_PILL,
  cardButtons,
  cardStateOf,
  createRows,
  kickerOf,
  olderReadingNotice,
  parseReading,
  readingFromMemo,
  refundsLine,
  refundsOf,
  reviewRows,
  swapTitle,
  rejectionsToReject,
  votesSummary,
  whyLine,
  type CardState,
} from "@/features/vote-drafts/domain/vote-card";
import { PROPOSAL_STATUSES } from "@/features/vote-drafts/domain/vote-draft";
import { swapMemo } from "@/features/vote-drafts/domain/draft-memo";
import { VOTE_ACTIONS, type VoteAction, type VoteRights } from "@/features/vote-drafts/domain/vote-rights";

const rights = (allowed: VoteAction[]): VoteRights =>
  Object.fromEntries(VOTE_ACTIONS.map((a) => [a, allowed.includes(a) ? { allowed: true } : { allowed: false, reason: "no" }])) as VoteRights;
const ids = (input: Partial<Parameters<typeof cardButtons>[0]> & { state: CardState }) =>
  cardButtons({ isSwap: true, rights: rights([]), mayCreate: false, voted: null, member: true, redraft: false, ...input }).map((b) => b.id);

describe("status words (Squads' names stay in data and Details)", () => {
  it("maps the seven proposal statuses onto the card's words", () => {
    const word = (status: (typeof PROPOSAL_STATUSES)[number]) => STATE_PILL[cardStateOf(status, false)].word;
    expect(PROPOSAL_STATUSES.map(word)).toEqual(["Voting open", "Voting open", "Rejected", "Ready to run", "Ready to run", "Done", "Cancelled"]);
    expect(STATE_PILL[cardStateOf(null, false)].word).toBe("Unknown");
    expect(STATE_PILL.suggested.word).toBe("Suggested");
  });

  it("an approved swap whose run failed its simulation is Out of date; no other status is", () => {
    expect(STATE_PILL[cardStateOf("Approved", true)].word).toBe("Out of date");
    expect(cardStateOf("Active", true)).toBe("open");
    expect(cardStateOf("Executed", true)).toBe("done");
  });

  it("colours: Rejected is red #e5484d, Done and Ready green, Out of date the accent orange, Suggested and Cancelled grey", () => {
    expect(STATE_PILL.rejected.tone).toBe("red");
    expect([STATE_PILL.done.tone, STATE_PILL.ready.tone]).toEqual(["green", "green"]);
    expect(STATE_PILL.stale.tone).toBe("stale");
    expect([STATE_PILL.suggested.tone, STATE_PILL.cancelled.tone]).toEqual(["muted", "muted"]);
  });
});

describe("kicker and title", () => {
  it("THRESH SUGGESTS; PROPOSAL #n · REAL MONEY on mainnet while it can still move money; the end states name themselves", () => {
    expect(kickerOf({ state: "suggested", network: "mainnet", transactionIndex: null })).toBe("THRESH SUGGESTS");
    expect(kickerOf({ state: "open", network: "mainnet", transactionIndex: 5 })).toBe("PROPOSAL #5 · REAL MONEY");
    expect(kickerOf({ state: "stale", network: "mainnet", transactionIndex: 5 })).toBe("PROPOSAL #5 · REAL MONEY");
    expect(kickerOf({ state: "open", network: "devnet", transactionIndex: 5 })).toBe("PROPOSAL #5 · DEVNET");
    expect(kickerOf({ state: "done", network: "mainnet", transactionIndex: 5 })).toBe("PROPOSAL #5 · DONE");
    expect(kickerOf({ state: "rejected", network: "mainnet", transactionIndex: 5 })).toBe("PROPOSAL #5 · REJECTED");
    expect(kickerOf({ state: "cancelled", network: "mainnet", transactionIndex: 5 })).toBe("PROPOSAL #5 · CANCELLED");
  });

  it("the title is the swap in words, from the draft's own amounts", () => {
    expect(swapTitle({ sell: "0.0147 SOL", receive: "0.88 USDC" })).toBe("Sell 0.0147 SOL for about 0.88 USDC");
  });
});

describe("which buttons show, per state and viewer", () => {
  it("voting open: Reject then Approve for a member who can vote; none once they voted, none logged out or not a member", () => {
    expect(ids({ state: "open", rights: rights(["approve", "reject"]) })).toEqual(["reject", "approve"]);
    expect(ids({ state: "open", rights: rights(["approve", "reject"]), voted: "approved" })).toEqual([]);
    expect(ids({ state: "open", rights: rights(["approve", "reject"]), voted: "rejected" })).toEqual([]);
    expect(ids({ state: "open", rights: rights([]) })).toEqual([]);
    expect(ids({ state: "open", rights: null })).toEqual([]);
  });

  it("ready to run: Run the swap (primary) only for a member who may execute; a non-swap says Run it", () => {
    expect(cardButtons({ state: "ready", isSwap: true, rights: rights(["execute"]), mayCreate: false, voted: null, member: true, redraft: false })).toEqual([{ id: "execute", label: "Run the swap", primary: true }]);
    expect(cardButtons({ state: "ready", isSwap: false, rights: rights(["execute"]), mayCreate: false, voted: null, member: true, redraft: false })[0].label).toBe("Run it");
    expect(ids({ state: "ready", rights: rights(["approve", "reject"]) })).toEqual([]);
  });

  it("ready to run: a vote-only member (no Execute) can cancel it, with a secondary Cancel this proposal and no Run", () => {
    expect(cardButtons({ state: "ready", isSwap: true, rights: rights(["cancel"]), mayCreate: false, voted: null, member: true, redraft: false })).toEqual([{ id: "cancel", label: "Cancel this proposal", primary: false }]);
  });

  it("ready to run: a member who may execute and cancel sees Cancel (secondary) before Run the swap (primary); a second member sees Cancel without having pressed Run", () => {
    const both = cardButtons({ state: "ready", isSwap: true, rights: rights(["execute", "cancel"]), mayCreate: false, voted: null, member: true, redraft: false });
    expect(both).toEqual([
      { id: "cancel", label: "Cancel this proposal", primary: false },
      { id: "execute", label: "Run the swap", primary: true },
    ]);
    // Their own cancel already counted (rights.cancel is refused): only Run is left.
    expect(ids({ state: "ready", rights: rights(["execute"]) })).toEqual(["execute"]);
  });

  it("out of date (a run failed its simulation): Cancel this proposal becomes the primary, only for a member who may cancel; never Run the swap", () => {
    expect(cardButtons({ state: "stale", isSwap: true, rights: rights(["cancel", "execute"]), mayCreate: false, voted: null, member: true, redraft: false }).map((b) => [b.label, b.primary])).toEqual([["Cancel this proposal", true]]);
    expect(ids({ state: "stale", rights: rights([]) })).toEqual([]);
  });

  it("cancelled or rejected: Make a fresh one for a member when it is the rule's latest; nobody else, nothing otherwise", () => {
    for (const state of ["cancelled", "rejected"] as const) {
      expect(cardButtons({ state, isSwap: true, rights: rights([]), mayCreate: false, voted: null, member: true, redraft: true })).toEqual([{ id: "fresh", label: "Make a fresh one", primary: true }]);
      expect(ids({ state, member: false, redraft: true })).toEqual([]);
      expect(ids({ state, member: true, redraft: false })).toEqual([]);
    }
  });

  it("suggested: Create proposal only for a member who may create it; done and unknown have no buttons", () => {
    expect(cardButtons({ state: "suggested", isSwap: true, rights: null, mayCreate: true, voted: null, member: true, redraft: false })).toEqual([{ id: "create", label: "Create proposal", primary: true }]);
    expect(ids({ state: "suggested", rights: null, mayCreate: false })).toEqual([]);
    expect(ids({ state: "done", rights: rights(["execute", "cancel"]), redraft: true })).toEqual([]);
    expect(ids({ state: "unknown", rights: rights(["approve"]) })).toEqual([]);
  });
});

describe("the votes on the left of the footer", () => {
  it("one bar per member who can vote: green for each approval, red for each rejection, grey for the rest", () => {
    const seats = (input: Partial<Parameters<typeof votesSummary>[0]> & { state: CardState }) => votesSummary({ approved: 0, rejected: 0, threshold: 2, voters: 3, voted: null, ...input })?.seats;
    expect(seats({ state: "open", rejected: 1 })).toEqual(["red", "empty", "empty"]);
    expect(seats({ state: "open", approved: 2, rejected: 1 })).toEqual(["green", "green", "red"]);
    expect(seats({ state: "open", approved: 1, voted: "approved" })).toEqual(["green", "empty", "empty"]);
    expect(seats({ state: "open" })).toEqual(["empty", "empty", "empty"]);
  });

  it("open: the counts and the threshold in words; the rejected part only when there is one", () => {
    expect(votesSummary({ state: "open", approved: 0, rejected: 0, threshold: 2, voters: 3, voted: null })).toEqual({ seats: ["empty", "empty", "empty"], line: "0 approved · needs 2 to pass", note: null });
    expect(votesSummary({ state: "open", approved: 0, rejected: 1, threshold: 2, voters: 3, voted: null })?.line).toBe("0 approved · 1 rejected · needs 2 to pass");
    expect(votesSummary({ state: "open", approved: 2, rejected: 1, threshold: 2, voters: 3, voted: null })?.line).toBe("2 approved · 1 rejected · needs 2 to pass");
    expect(votesSummary({ state: "open", approved: 1, rejected: 0, threshold: 2, voters: 3, voted: "approved" })).toEqual({ seats: ["green", "empty", "empty"], line: "1 approved · needs 2 to pass", note: "You approved · waiting for 1 more" });
    expect(votesSummary({ state: "open", approved: 0, rejected: 1, threshold: 2, voters: 3, voted: "rejected" })?.note).toBe("You rejected");
  });

  it("ready and done: the approvals (plus rejections when any); rejected: the rejections and nothing after them", () => {
    expect(votesSummary({ state: "ready", approved: 2, rejected: 0, threshold: 2, voters: 3, voted: "approved" })).toEqual({ seats: ["green", "green", "empty"], line: "2 approved", note: null });
    expect(votesSummary({ state: "done", approved: 2, rejected: 0, threshold: 2, voters: 3, voted: null })).toEqual({ seats: ["green", "green", "empty"], line: "2 approved", note: null });
    expect(votesSummary({ state: "done", approved: 2, rejected: 1, threshold: 2, voters: 3, voted: null })?.line).toBe("2 approved · 1 rejected");
    expect(votesSummary({ state: "rejected", approved: 0, rejected: 2, threshold: 2, voters: 3, voted: null })).toEqual({ seats: ["red", "red", "empty"], line: "2 rejected", note: null });
  });

  it("falls back to the threshold for the bars when the member list wasn't read", () => {
    expect(votesSummary({ state: "open", approved: 1, rejected: 0, threshold: 2, voters: null, voted: null })?.seats).toEqual(["green", "empty"]);
  });

  it("suggested, cancelled and unknown show no votes", () => {
    for (const state of ["suggested", "cancelled", "unknown"] as const) expect(votesSummary({ state, approved: 2, rejected: 0, threshold: 2, voters: 3, voted: null })).toBeNull();
  });

  it("Squads' rejection cutoff: voters - threshold + 1 rejections reject (3 voters, threshold 2: 2 rejections)", () => {
    expect(rejectionsToReject(3, 2)).toBe(2);
    expect(rejectionsToReject(3, 3)).toBe(1);
    expect(rejectionsToReject(5, 3)).toBe(3);
  });
});

describe("readings", () => {
  it("only '<asset> <percent>%' is a reading", () => {
    expect(parseReading("SOL 77.9%")).toEqual({ asset: "SOL", pct: 77.9 });
    for (const text of ["1 in 24h", "$2,500", "unknown", "SOL", "", null]) expect(parseReading(text)).toBeNull();
  });

  it("reads the rule and its reading back from Thresh's own memo, strictly", () => {
    const memo = swapMemo("Keep SOL at or below 65% of the treasury", "SOL 77.9%", { sell: "0.0147 SOL", receive: "0.88 USDC", quotedAt: "2026-12-06 10:46 UTC" });
    expect(readingFromMemo(memo)).toEqual({ ruleText: "Keep SOL at or below 65% of the treasury", now: "SOL 77.9%" });
    expect(readingFromMemo("Thresh draft: Keep SOL under 65% broke: SOL 77.9%")).toEqual({ ruleText: "Keep SOL under 65%", now: "SOL 77.9%" });
    expect(readingFromMemo("Someone else's memo")).toBeNull();
    expect(readingFromMemo(null)).toBeNull();
  });
});

describe("the older-reading notice", () => {
  const madeAtMs = Date.UTC(2026, 11, 6, 10, 46);
  it("says so, in the design's words, when the reading moved by more than 3 points", () => {
    expect(olderReadingNotice({ then: "SOL 77.9%", now: "SOL 84.6%", madeAtMs })).toBe(
      "Made at 10:46 UTC, when SOL was 77.9%. It is 84.6% now, so this swap may be too small (or too large) to fix the rule.",
    );
    expect(olderReadingNotice({ then: "SOL 84.6%", now: "SOL 70%", madeAtMs })).toContain("It is 70% now");
  });

  it("3 points or less is nothing to say", () => {
    expect(OLDER_READING_POINTS).toBe(3);
    expect(olderReadingNotice({ then: "SOL 77.9%", now: "SOL 80.9%", madeAtMs })).toBeNull();
    expect(olderReadingNotice({ then: "SOL 77.9%", now: "SOL 80.95%", madeAtMs })).not.toBeNull();
  });

  it("nothing stored, nothing live, not percentages, another asset, or no time: nothing", () => {
    expect(olderReadingNotice({ then: null, now: "SOL 84.6%", madeAtMs })).toBeNull();
    expect(olderReadingNotice({ then: "SOL 77.9%", now: null, madeAtMs })).toBeNull();
    expect(olderReadingNotice({ then: "1 in 24h", now: "3 in 24h", madeAtMs })).toBeNull();
    expect(olderReadingNotice({ then: "SOL 77.9%", now: "USDC 90%", madeAtMs })).toBeNull();
    expect(olderReadingNotice({ then: "SOL 77.9%", now: "SOL 84.6%", madeAtMs: null })).toBeNull();
  });
});

describe("the why line", () => {
  const share = { asset: "SOL", limitPct: 65 };
  it("a share rule read live: brings the asset back to its limit, and the reading now", () => {
    expect(whyLine({ ruleText: "Keep SOL at or below 65% of the treasury", share, now: "SOL 84.6%", then: "SOL 77.9%" })).toBe("Brings SOL back to 65% of the treasury. It is 84.6% now.");
  });
  it("any other rule read live: its words, then what it reads now", () => {
    expect(whyLine({ ruleText: "No payment over $2,000.", share: null, now: "1 in 24h", then: null })).toBe("No payment over $2,000. It reads 1 in 24h now.");
  });
  it("without a live reading (the vote page): its words and what it read when the vote was made", () => {
    expect(whyLine({ ruleText: "Keep SOL at or below 65% of the treasury", share: null, now: null, then: "SOL 77.9%" })).toBe("Keep SOL at or below 65% of the treasury. It read SOL 77.9% when this was made.");
    expect(whyLine({ ruleText: "Keep SOL under 65%", share: null, now: null, then: null })).toBe("Keep SOL under 65%.");
    expect(whyLine({ ruleText: null, share, now: "SOL 84.6%", then: null })).toBeNull();
  });
});

describe("deposit refunds", () => {
  it("off (no rentCollector): the line, on done, cancelled and rejected cards only", () => {
    expect(refundsOf(null)).toBe("off");
    expect(refundsOf("DYypFPdvyQgYDhwxcm9ZSYjdWrBZi73CS3fWWfzxmeL8")).toBe("on");
    expect(refundsOf(undefined)).toBe("unknown");
    for (const state of ["done", "cancelled", "rejected"] as const) expect(refundsLine(state, "off")).toBe(REFUNDS_OFF_LINE);
    expect(REFUNDS_OFF_LINE).toBe("Deposit refunds are off for this squad");
    for (const state of ["suggested", "open", "ready", "stale", "unknown"] as const) expect(refundsLine(state, "off")).toBeNull();
  });
  it("on or unknown: nothing about deposits (no dead 'Send deposit to vault')", () => {
    for (const state of ["done", "cancelled", "rejected"] as const) {
      expect(refundsLine(state, "on")).toBeNull();
      expect(refundsLine(state, "unknown")).toBeNull();
    }
  });
});

describe("modal rows", () => {
  it("Create proposal: four rows, SOL only", () => {
    const rows = createRows({ swap: "Sell 0.0147 SOL → about 0.88 USDC", simulationOk: true, threshold: 2, costLamports: 7_500_000 });
    expect(rows).toEqual([
      { label: "The swap", value: "Sell 0.0147 SOL → about 0.88 USDC" },
      { label: "Price checked", value: "just now · would work", tone: "green" },
      { label: "Money moves from", value: "the vault, after 2 approvals" },
      { label: "You pay now", value: "about 0.0075 SOL" },
    ]);
    expect(createRows({ swap: "x", simulationOk: false, threshold: 1, costLamports: null }).map((r) => r.value)).toEqual(["x", "just now · would fail", "the vault, after 1 approval", "not measured"]);
  });

  it("a review: what it does, simulated now, fee payer", () => {
    expect(reviewRows({ summary: "Approve proposal #4", simulationOk: true, unitsConsumed: 31_204, feePayer: "EyCa…sS1q" })).toEqual([
      { label: "What it does", value: "Approve proposal #4" },
      { label: "Simulated now", value: "works · 31,204 compute units", tone: "green" },
      { label: "Fee payer", value: "EyCa…sS1q" },
    ]);
    expect(reviewRows({ summary: "s", simulationOk: false, unitsConsumed: null, feePayer: "f" })[1]).toEqual({ label: "Simulated now", value: "failed", tone: "red" });
  });
});
