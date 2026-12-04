import { describe, expect, it } from "vitest";

import { shownVote, type DraftingView } from "@/features/rules/presentation/vote-state";
import type { VoteDraft } from "@/features/vote-drafts/domain/vote-draft";

const draft = (transactionIndex: number): VoteDraft => ({
  ruleId: "r-1",
  network: "devnet",
  multisig: "m",
  transactionIndex,
  proposalPda: `p-${transactionIndex}`,
  signature: `s-${transactionIndex}`,
  explorerUrl: "https://explorer.solana.com/tx/s?cluster=devnet",
  squadsUrl: null,
  threshold: 2,
  proposal: { status: "Active", approvals: 0, rejections: 0 },
  transfer: null,
  swap: null,
  action: null,
  memo: null,
});

describe("shownVote", () => {
  it("shows the open vote the server lists", () => {
    expect(shownVote(null, { available: true, drafts: { "r-1": draft(3) } }, "r-1")).toEqual({ draft: draft(3) });
    expect(shownVote(null, { available: true, drafts: {} }, "r-1")).toBeNull();
    expect(shownVote(null, { available: false, reason: "mainnet: read-only" }, "r-1")).toBeNull();
  });

  it("shows a vote just drafted until the server data is refreshed", () => {
    const before: DraftingView = { available: true, drafts: {} };
    const local = { draft: draft(4), note: "x", basis: before };
    expect(shownVote(local, before, "r-1")).toEqual({ draft: draft(4), note: "x" });
  });

  it("refreshed data wins: a vote no longer open clears the card (and frees Draft a vote)", () => {
    const before: DraftingView = { available: true, drafts: { "r-1": draft(3) } };
    const local = { draft: draft(3), basis: before };
    const refreshed: DraftingView = { available: true, drafts: {} };
    expect(shownVote(local, refreshed, "r-1")).toBeNull();
    expect(shownVote(null, refreshed, "r-1")).toBeNull();
  });

  it("refreshed data that lists the new vote shows it from the server", () => {
    const before: DraftingView = { available: true, drafts: {} };
    const local = { draft: draft(4), basis: before };
    expect(shownVote(local, { available: true, drafts: { "r-1": draft(4) } }, "r-1")).toEqual({ draft: draft(4) });
  });
});
