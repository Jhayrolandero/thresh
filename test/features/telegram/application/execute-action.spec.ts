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
  voters: 2,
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

describe("the reply for a suggestion (Level 1: Thresh can't create it on chain)", () => {
  const SUGGESTION = {
    suggestionId: "5d2b1c7e-1f2a-4b3c-8d4e-5f6a7b8c9d0e",
    ruleId: "11111111-1111-4111-8111-111111111111",
    network: "mainnet" as const,
    multisig: WALLET,
    vault: WALLET,
    sell: "0.01474 SOL",
    receive: "0.86619 USDC",
    quotedAt: Date.UTC(2026, 11, 6, 4, 30),
    memo: "memo",
    path: `/t/${WALLET}/votes/5d2b1c7e-1f2a-4b3c-8d4e-5f6a7b8c9d0e`,
    ruleText: "Keep SOL at or below 65% of the treasury",
    now: "SOL 84.6%",
  };

  it("says Thresh suggests, the swap, that nothing is traded, and the mainnet warning, with a Create proposal button to its page; nothing logged as drafted", async () => {
    const d = { ...deps({ status: "suggested", suggestion: SUGGESTION }), voteLinks: { appBaseUrl: "https://thresh.example/", miniAppUrl: "https://t.me/bot/app" } };
    const reply = await executeAction(d, { address: WALLET, network: "mainnet" }, voteAction("mainnet"));
    expect(reply.line).toBe(["Thresh suggests: sell 0.01474 SOL for about 0.86619 USDC.", "Nothing has been traded yet.", "mainnet · approving trades real funds inside the vault"].join("\n"));
    expect(reply.line).not.toMatch(/drafted/i);
    expect(reply.buttons).toEqual([{ text: "Create proposal", url: `https://t.me/bot/app?startapp=${SUGGESTION.suggestionId}` }]);
  });

  it("an open suggestion asked for again gets the same words", async () => {
    const line = await run({ status: "already_open", suggestion: SUGGESTION }, "mainnet");
    expect(line).toMatch(/^Thresh suggests: sell 0\.01474 SOL/);
  });
});
