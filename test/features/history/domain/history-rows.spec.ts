import { describe, expect, it } from "vitest";

import { HISTORY_FILTERS, matchesFilter } from "@/features/history/domain/history-row";
import { buildHistoryRows } from "@/features/history/domain/history-rows";
import type { TransferLeg } from "@/features/history/domain/transfer-leg";
import { voteRow, type VoteEntry } from "@/features/history/domain/vote-rows";

const VAULT = "3AKLyQqJy2vtwPD1gbCXB7bCGxhyYf6k7nCRKPwS3idi";
const THRESH = "W6G1dJmVSbNvPWF3A1CAPG7bWS1Cc2n4VHH8bWb2S4h3";
const SOL = "So11111111111111111111111111111111111111111";
const treasury = { address: VAULT, network: "mainnet" as const };

const leg = (signature: string, blockTime: number): TransferLeg => ({ signature, blockTime, from: "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F", to: VAULT, mint: SOL, rawAmount: "30000000", decimals: 9 });

const SWAP_MEMO = "Thresh draft: Keep SOL at or below 65% broke: SOL is 70%. Sells 0.005004 SOL for ~0.2955 USDC (Jupiter quote 08:10).";
const vote = (over: Partial<VoteEntry>): VoteEntry => ({
  draftId: "d3",
  transactionIndex: 3,
  signature: "votesig3",
  proposalPda: "pda3",
  rule: "Keep SOL at or below 65%",
  memo: SWAP_MEMO,
  creator: THRESH,
  createdAtMs: Date.UTC(2026, 11, 6, 8, 11),
  ...over,
});

describe("voteRow", () => {
  it("reads like the design's Swap proposal row: number, rule, amounts, proposer, date, transaction link", () => {
    expect(voteRow(vote({}), "mainnet")).toEqual({
      id: "vote:d3",
      kind: "vote",
      icon: "⇄",
      iconTone: "accent",
      title: "Swap proposal #3",
      titleTone: "accent",
      detail: "Keep SOL at or below 65%: swap inside the vault",
      amount: "0.005004 SOL → ~0.2955 USDC",
      amountTone: "neutral",
      address: "W6G1…S4h3 (Thresh)",
      timeMs: Date.UTC(2026, 11, 6, 8, 11),
      date: "2026-12-06 08:11",
      href: "https://explorer.solana.com/tx/votesig3",
    });
  });

  it("says Details on chain with a dash when the memo and rule can't be read, and opens the proposal account when the signature is unknown", () => {
    const row = voteRow(vote({ rule: null, memo: null, creator: null, signature: null, transactionIndex: 1 }), "devnet");
    expect(row).toMatchObject({ title: "Proposal #1", detail: "Details on chain", amount: "—", amountTone: "dim", address: "Thresh", href: "https://explorer.solana.com/address/pda3?cluster=devnet" });
  });

  it("drops a full stop that ends the rule's words before adding the action", () => {
    expect(voteRow(vote({ rule: "Keep SOL at or below 65% of the treasury, down from 77.8% today." }), "mainnet").detail).toBe(
      "Keep SOL at or below 65% of the treasury, down from 77.8% today: swap inside the vault",
    );
  });

  it("is a plain Proposal when the memo names no swap, and keeps the rule's words", () => {
    expect(voteRow(vote({ memo: "Thresh draft: Keep SOL under 40% broke: 55%" }), "mainnet")).toMatchObject({ title: "Proposal #3", detail: "Keep SOL at or below 65%", amount: "—" });
  });
});

describe("buildHistoryRows", () => {
  const legs = [leg("t-new", 1796391500), leg("t-old", 1796391485)];

  it("merges transfers and votes into one list, newest first", () => {
    const rows = buildHistoryRows({
      legs,
      votes: [vote({ draftId: "mid", createdAtMs: 1796391490_000 }), vote({ draftId: "top", createdAtMs: 1796391600_000 }), vote({ draftId: "last", createdAtMs: 1796391000_000 })],
      treasury,
    });
    expect(rows.map((r) => r.id)).toEqual(["vote:top", "tx:t-new", "vote:mid", "tx:t-old", "vote:last"]);
    expect(rows.map((r) => r.timeMs)).toEqual([...rows.map((r) => r.timeMs)].sort((a, b) => b - a));
  });

  it("lists votes alone when there are no transfers (devnet, or Helius down), and transfers alone when there are no votes", () => {
    expect(buildHistoryRows({ legs: [], votes: [vote({})], treasury }).map((r) => r.kind)).toEqual(["vote"]);
    expect(buildHistoryRows({ legs, votes: [], treasury }).map((r) => r.kind)).toEqual(["transfer", "transfer"]);
  });

  it("filters by kind: All, Transfers, Squads votes", () => {
    const rows = buildHistoryRows({ legs, votes: [vote({})], treasury });
    const by = (id: (typeof HISTORY_FILTERS)[number]["id"]) => rows.filter((r) => matchesFilter(r, id)).map((r) => r.kind);
    expect(by("all")).toHaveLength(3);
    expect(by("transfer")).toEqual(["transfer", "transfer"]);
    expect(by("vote")).toEqual(["vote"]);
  });

  it("puts a transaction that straddles two Load older pages in one row once both pages are in", () => {
    const first = [{ ...leg("straddle", 1796391500), mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", rawAmount: "500000", decimals: 6 }];
    const second = [leg("straddle", 1796391500)];
    expect(buildHistoryRows({ legs: first, votes: [], treasury })[0].detail).toBe("USDC");
    const merged = buildHistoryRows({ legs: [...first, ...second], votes: [], treasury });
    expect(merged).toHaveLength(1);
    expect(merged[0].detail).toBe("USDC, plus 0.03 SOL");
  });
});
