import { describe, expect, it, vi } from "vitest";

import { executeAction, type ExecuteDeps } from "@/features/telegram/application/execute-action";
import { suggestVote, type DraftDeps } from "@/features/vote-drafts/application/draft-vote";
import { createJupiterClient } from "@/features/vote-drafts/data/jupiter-client";
import { memoryDraftStore } from "@/features/vote-drafts/data/squad-draft-repository";
import type { SquadsReader } from "@/features/vote-drafts/data/squads-chain";
import type { BrokenRuleInput } from "@/features/vote-drafts/domain/broken-rule";
import { USDC, type HoldingsView } from "@/features/vote-drafts/domain/swap-plan";
import type { VoteDraft, DraftOutcome } from "@/features/vote-drafts/domain/vote-draft";
import { NATIVE_SOL_ADDRESS } from "@/features/treasury/domain/coin-mints";

import { CHECK_MULTISIG, CHECK_VAULT, fakeJupiter, recordedAlt } from "../../vote-drafts/jupiter-fixtures";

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
  it("an open mainnet swap shows what it swaps, the least it accepts, the stale-quote sentence, the link and the warning", async () => {
    const line = await run({ status: "already_open", draft: MAINNET_SWAP }, "mainnet");
    expect(line).toBe(
      [
        "A vote for this rule is already open (proposal 2, 0 of 2 votes)",
        "Swap 0.01474 SOL → 0.86619 USDC (at least 0.86 USDC)",
        "Price may have moved; Squads executes at the route's slippage limit.",
        MAINNET_SWAP.explorerUrl,
        "mainnet · approving trades real funds inside the vault",
      ].join("\n"),
    );
  });

  it("a mainnet swap with a projected reading shows it after the swap, at the quoted output and at the minimum", async () => {
    const draft: VoteDraft = { ...MAINNET_SWAP, swap: { ...SWAP, projected: { quoted: 32, minimum: 30.5 } } };
    const line = await run({ status: "already_open", draft }, "mainnet");
    expect(line.split("\n").slice(0, 4)).toEqual([
      "A vote for this rule is already open (proposal 2, 0 of 2 votes)",
      "Swap 0.01474 SOL → 0.86619 USDC (at least 0.86 USDC)",
      "Rule reads 32% at the quoted output, 30.5% at the minimum.",
      "Price may have moved; Squads executes at the route's slippage limit.",
    ]);
  });

  it("a memo-only mainnet vote says that no funds move, then shows the memo and the link", async () => {
    const draft: VoteDraft = { ...MAINNET_SWAP, swap: null, action: "memo", memo: "Rebalance the rule by hand" };
    const line = await run({ status: "already_open", draft }, "mainnet");
    expect(line).toBe(
      [
        "A vote for this rule is already open (proposal 2, 0 of 2 votes)",
        "Memo only: no funds move",
        "Rebalance the rule by hand",
        MAINNET_SWAP.explorerUrl,
        "mainnet · approving trades real funds inside the vault",
      ].join("\n"),
    );
  });

  it("an open devnet stand-in transfer (an old vote) shows the amount in SOL and the shortened destination, with no warning", async () => {
    const draft: VoteDraft = { ...BASE, transfer: { lamports: 10_000_000, destination: DEST, basis: "fixed" } };
    const line = await run({ status: "already_open", draft }, "devnet");
    expect(line).toBe(
      [
        "A vote for this rule is already open (proposal 2, 0 of 2 votes)",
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

/**
 * The group's "draft a vote" (the tap on Save) with the real suggestion path behind it and Thresh's own key funded and
 * propose-only on the Squad (the case that used to create a proposal): the reply is the suggestion and its Create
 * proposal button, and nothing is created on chain: the store holds one suggestion and no pending or submitted row.
 */
describe("the Telegram draft with a funded Thresh key (brief, 2026-12-06: Thresh never creates a proposal)", () => {
  const THRESH = "4Bdm9XBxe9RJqEUdskBuhvEuH9nmHd4oZedh3oKYwucg";
  const MEMBER = "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q";
  const RULE_ID = "11111111-1111-4111-8111-111111111111";
  const RULE: BrokenRuleInput = { ruleId: RULE_ID, ruleText: "Keep at least 30% in stablecoins", now: "20.1%", shareCap: null, stableFloor: { sharePct: 20.1, minPct: 30 } };
  const HOLDINGS: HoldingsView = {
    totalValueUsd: 1.24,
    positions: [
      { mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9, amountRaw: BigInt(15_000_000), valueUsd: 0.99, stable: false },
      { mint: USDC.mint, symbol: "USDC", decimals: 6, amountRaw: BigInt(250_000), valueUsd: 0.25, stable: true },
    ],
  };

  function realSuggestions() {
    const store = memoryDraftStore();
    const reader: SquadsReader = {
      readMultisig: async () => ({ threshold: 2, transactionIndex: 4, staleTransactionIndex: 0, rentCollector: null, members: [{ key: THRESH, permissions: 1 }, { key: MEMBER, permissions: 7 }] }),
      lamports: async () => 10_000_000_000,
      readProposal: async () => ({ status: "Active", approvals: 0, rejections: 0 }),
      transactionCreator: async () => MEMBER,
      vaultMemo: async () => null,
      tokenBalance: async () => BigInt(15_000_000),
      lookupTables: async () => [recordedAlt()],
      signatureStatus: async () => null,
    };
    const draftDeps: DraftDeps = { reader, store, jupiter: createJupiterClient({ fetch: fakeJupiter("ok").fetch }), now: () => Date.parse("2026-12-04T14:07:31Z") };
    const treasury = { id: "1c9e7f2a-3b4d-4e5f-8a6b-7c8d9e0f1a2b", network: "mainnet" as const, address: CHECK_VAULT, multisig: CHECK_MULTISIG };
    const record = vi.fn();
    const executeDeps: ExecuteDeps = {
      manage: {} as never,
      treasuries: {} as never,
      draftVote: (_target, ruleId) => suggestVote(draftDeps, treasury, { ...RULE, ruleId }, HOLDINGS),
      record,
      voteLinks: { appBaseUrl: "https://thresh.example/", miniAppUrl: "https://t.me/bot/app" },
    };
    return { store, executeDeps, record };
  }

  it("replies with the suggestion and a Create proposal button, and creates nothing on chain", async () => {
    const { store, executeDeps, record } = realSuggestions();
    const reply = await executeAction(executeDeps, { address: CHECK_VAULT, network: "mainnet" }, voteAction("mainnet"));
    expect(reply.line).toMatch(/^Thresh suggests: sell [\d.]+ SOL for about [\d.]+ USDC\.\nNothing has been traded yet\./);
    expect(reply.line).not.toMatch(/drafted/i);
    expect(reply.buttons).toEqual([{ text: "Create proposal", url: expect.stringContaining("https://t.me/bot/app?startapp=") }]);
    expect(store.rows.map((r) => r.status)).toEqual(["suggested"]);
    expect(store.rows[0]).toMatchObject({ transactionIndex: null, proposalPda: null, signature: null, createdBy: null });
    expect(record).not.toHaveBeenCalled();
  });

  it("asked again, shows the same suggestion instead of making another", async () => {
    const { store, executeDeps } = realSuggestions();
    const first = await executeAction(executeDeps, { address: CHECK_VAULT, network: "mainnet" }, voteAction("mainnet"));
    const second = await executeAction(executeDeps, { address: CHECK_VAULT, network: "mainnet" }, voteAction("mainnet"));
    expect(second.buttons).toEqual(first.buttons);
    expect(store.rows).toHaveLength(1);
  });
});
