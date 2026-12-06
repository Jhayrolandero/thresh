import { describe, expect, it } from "vitest";

import { shownVote, type DraftingView } from "@/features/rules/presentation/vote-state";
import type { VoteDraft } from "@/features/vote-drafts/domain/vote-draft";
import type { VoteSuggestion } from "@/features/vote-drafts/domain/vote-suggestion";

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
  voters: 2,
  proposal: { status: "Active", approvals: 0, rejections: 0 },
  transfer: null,
  swap: null,
  action: null,
  memo: null,
});

describe("shownVote", () => {
  it("shows the open vote the server lists", () => {
    expect(shownVote(null, { available: true, drafts: { "r-1": draft(3) }, suggestions: {} }, "r-1")).toEqual({ draft: draft(3) });
    expect(shownVote(null, { available: true, drafts: {}, suggestions: {} }, "r-1")).toBeNull();
    expect(shownVote(null, { available: false, reason: "mainnet: read-only" }, "r-1")).toBeNull();
  });

  it("shows a vote just drafted until the server data is refreshed", () => {
    const before: DraftingView = { available: true, drafts: {}, suggestions: {} };
    const local = { draft: draft(4), note: "x", basis: before };
    expect(shownVote(local, before, "r-1")).toEqual({ draft: draft(4), note: "x" });
  });

  it("refreshed data wins: a vote no longer open clears the card (and frees Draft a vote)", () => {
    const before: DraftingView = { available: true, drafts: { "r-1": draft(3) }, suggestions: {} };
    const local = { draft: draft(3), basis: before };
    const refreshed: DraftingView = { available: true, drafts: {}, suggestions: {} };
    expect(shownVote(local, refreshed, "r-1")).toBeNull();
    expect(shownVote(null, refreshed, "r-1")).toBeNull();
  });

  it("refreshed data that lists the new vote shows it from the server", () => {
    const before: DraftingView = { available: true, drafts: {}, suggestions: {} };
    const local = { draft: draft(4), basis: before };
    expect(shownVote(local, { available: true, drafts: { "r-1": draft(4) }, suggestions: {} }, "r-1")).toEqual({ draft: draft(4) });
  });

  it("shows Thresh's suggestion for a rule with no open vote, and an open vote over a suggestion (a member created it)", () => {
    const suggestion: VoteSuggestion = { suggestionId: "s-1", ruleId: "r-1", network: "mainnet", multisig: "m", vault: "v", sell: "0.01 SOL", receive: "1.3 USDC", quotedAt: 0, memo: "memo", path: "/t/v/votes/s-1", ruleText: "r", now: "n" };
    expect(shownVote(null, { available: true, drafts: {}, suggestions: { "r-1": suggestion } }, "r-1")).toEqual({ suggestion });
    expect(shownVote(null, { available: true, drafts: { "r-1": draft(5) }, suggestions: { "r-1": suggestion } }, "r-1")).toEqual({ draft: draft(5) });
    const before: DraftingView = { available: true, drafts: {}, suggestions: {} };
    expect(shownVote({ suggestion, note: "n", basis: before }, before, "r-1")).toEqual({ suggestion, note: "n" });
  });

  it("a suggestion the row just made (Draft a vote) opens the Create proposal modal; one the server lists does not", () => {
    const suggestion: VoteSuggestion = { suggestionId: "s-1", ruleId: "r-1", network: "mainnet", multisig: "m", vault: "v", sell: "0.01 SOL", receive: "1.3 USDC", quotedAt: 0, memo: "memo", path: "/t/v/votes/s-1", ruleText: "r", now: "n" };
    const before: DraftingView = { available: true, drafts: {}, suggestions: {} };
    expect(shownVote({ suggestion, openCreate: true, basis: before }, before, "r-1")).toMatchObject({ suggestion, openCreate: true });
    const refreshed: DraftingView = { available: true, drafts: {}, suggestions: { "r-1": suggestion } };
    expect(shownVote({ suggestion, openCreate: true, basis: before }, refreshed, "r-1")).toEqual({ suggestion });
  });
});
