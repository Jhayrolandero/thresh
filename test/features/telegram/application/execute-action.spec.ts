import { describe, expect, it, vi } from "vitest";

import { executeAction, type ExecuteDeps } from "@/features/telegram/application/execute-action";
import type { VoteDraft, DraftOutcome } from "@/features/vote-drafts/domain/vote-draft";

const WALLET = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const DEST = "7GK2xUQf1bSxY2JmSyFr4cQ9vTg8mNwPZdLkR3aHe9Vw";
const voteAction = (network: "devnet" | "mainnet") => ({ kind: "draft_vote" as const, ruleId: "11111111-1111-4111-8111-111111111111", ruleText: "Keep SOL low", network });

const BASE: VoteDraft = {
  draftId: "2b7c9a51-0d2e-4f43-9b8a-5c1d2e3f4a5b",
  ruleId: null,
  network: "devnet",
  multisig: WALLET,
  transactionIndex: 2,
  proposalPda: "pda",
  signature: "sig",
  explorerUrl: "https://explorer.solana.com/tx/sig?cluster=devnet",
  squadsUrl: null,
  threshold: 2,
  proposal: { status: "Active", approvals: 0, rejections: 0 },
  transfer: null,
  swap: null,
  action: null,
  memo: null,
};

const SWAP = {
  sell: "0.01474 SOL",
  receive: "0.86619 USDC",
  minimumReceive: "0.86 USDC",
  quotedAt: Date.UTC(2026, 11, 6, 4, 30),
  slippageBps: 50,
  priceImpactPct: 0.1,
  capped: false,
  sizing: "direct" as const,
  projected: null,
};

const MAINNET_SWAP: VoteDraft = {
  ...BASE,
  network: "mainnet",
  explorerUrl: "https://explorer.solana.com/tx/sig",
  squadsUrl: `https://app.squads.so/squads/${WALLET}/transactions`,
  action: "swap",
  swap: SWAP,
};

function deps(outcome: DraftOutcome): ExecuteDeps {
  return { manage: {} as never, treasuries: {} as never, draftVote: vi.fn(async () => outcome) };
}

const run = (outcome: DraftOutcome, network: "devnet" | "mainnet") =>
  executeAction(deps(outcome), { address: WALLET, network }, voteAction(network)).then((reply) => reply.line);

describe("the vote reply in Telegram", () => {
  it("a mainnet swap shows what it swaps, the least it accepts, the stale-quote sentence, the link and the warning", async () => {
    const line = await run({ status: "drafted", draft: MAINNET_SWAP }, "mainnet");
    expect(line).toBe(
      [
        "Vote drafted (proposal 2, 0 of 2 votes)",
        "Swap 0.01474 SOL → 0.86619 USDC (at least 0.86 USDC)",
        "Price may have moved; Squads executes at the route's slippage limit.",
        MAINNET_SWAP.explorerUrl,
        "mainnet · approving trades real funds inside the vault",
      ].join("\n"),
    );
  });

  it("a mainnet swap with a projected reading shows it after the swap, at the quoted output and at the minimum", async () => {
    const draft: VoteDraft = { ...MAINNET_SWAP, swap: { ...SWAP, projected: { quoted: 32, minimum: 30.5 } } };
    const line = await run({ status: "drafted", draft }, "mainnet");
    expect(line.split("\n").slice(0, 4)).toEqual([
      "Vote drafted (proposal 2, 0 of 2 votes)",
      "Swap 0.01474 SOL → 0.86619 USDC (at least 0.86 USDC)",
      "Rule reads 32% at the quoted output, 30.5% at the minimum.",
      "Price may have moved; Squads executes at the route's slippage limit.",
    ]);
  });

  it("a memo-only mainnet vote says that no funds move, then shows the memo and the link", async () => {
    const draft: VoteDraft = { ...MAINNET_SWAP, swap: null, action: "memo", memo: "Rebalance the rule by hand" };
    const line = await run({ status: "drafted", draft }, "mainnet");
    expect(line).toBe(
      [
        "Vote drafted (proposal 2, 0 of 2 votes)",
        "Memo only: no funds move",
        "Rebalance the rule by hand",
        MAINNET_SWAP.explorerUrl,
        "mainnet · approving trades real funds inside the vault",
      ].join("\n"),
    );
  });

  it("a devnet stand-in transfer shows the amount in SOL and the shortened destination, with no warning", async () => {
    const draft: VoteDraft = { ...BASE, transfer: { lamports: 10_000_000, destination: DEST, basis: "fixed" } };
    const line = await run({ status: "drafted", draft }, "devnet");
    expect(line).toBe(
      [
        "Vote drafted (proposal 2, 0 of 2 votes)",
        `Stand-in transfer: 0.01 SOL to ${DEST.slice(0, 4)}…${DEST.slice(-4)}`,
        draft.explorerUrl,
      ].join("\n"),
    );
  });

  it("an already open vote read back from storage shows its memo only, with the link", async () => {
    const draft: VoteDraft = { ...BASE, memo: "Keep SOL under 40%" };
    const line = await run({ status: "already_open", draft }, "devnet");
    expect(line).toBe(["A vote for this rule is already open (proposal 2, 0 of 2 votes)", "Keep SOL under 40%", BASE.explorerUrl].join("\n"));
  });
});
