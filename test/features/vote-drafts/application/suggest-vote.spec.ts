import { describe, expect, it, vi } from "vitest";

import { IN_FLIGHT_LINE, draftVote, type DraftDeps, type DraftTreasury } from "@/features/vote-drafts/application/draft-vote";
import { createJupiterClient } from "@/features/vote-drafts/data/jupiter-client";
import { memoryDraftStore } from "@/features/vote-drafts/data/squad-draft-repository";
import type { DraftPlan, Simulation, SquadsReader } from "@/features/vote-drafts/data/squads-chain";
import type { DecodedMultisigState } from "@/features/treasury/data/solana/squads";
import { NATIVE_SOL_ADDRESS } from "@/features/treasury/domain/coin-mints";
import type { BrokenRuleInput } from "@/features/vote-drafts/domain/broken-rule";
import { USDC, type HoldingsView } from "@/features/vote-drafts/domain/swap-plan";
import type { ProposalState } from "@/features/vote-drafts/domain/vote-draft";

import { CHECK_MULTISIG, CHECK_VAULT, fakeJupiter, recordedAlt, type QuoteAnswer } from "../jupiter-fixtures";

/**
 * Level 1 (brief, 2026-12-06): where Thresh would draft but can't create on chain itself, draftVote saves a
 * suggestion (nothing on chain, no Thresh key) for a member with Propose permission to create.
 */
const PROPOSER = "4Bdm9XBxe9RJqEUdskBuhvEuH9nmHd4oZedh3oKYwucg";
const MEMBER = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const RICH_MEMBER = "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q";
const SOL = 1_000_000_000;
const RULE_ID = "a2f3c4d5-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
const MAINNET: DraftTreasury = { id: "1c9e7f2a-3b4d-4e5f-8a6b-7c8d9e0f1a2b", network: "mainnet", address: CHECK_VAULT, multisig: CHECK_MULTISIG };
const RULE: BrokenRuleInput = { ruleId: RULE_ID, ruleText: "Keep at least 30% in stablecoins", now: "20.1%", shareCap: null, stableFloor: { sharePct: 20.1, minPct: 30 } };
const HOLDINGS: HoldingsView = {
  totalValueUsd: 1.24,
  positions: [
    { mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9, amountRaw: BigInt(15_000_000), valueUsd: 0.99, stable: false },
    { mint: USDC.mint, symbol: "USDC", decimals: 6, amountRaw: BigInt(250_000), valueUsd: 0.25, stable: true },
  ],
};

type Options = {
  /** Thresh's permissions; null: Thresh is not a member. */
  thresh?: number | null;
  proposerLamports?: number;
  noKey?: boolean;
  quotes?: QuoteAnswer | null;
  proposals?: Record<number, ProposalState | null>;
  creator?: string;
  /** What the chain says of a signature (the member's create). */
  signatureStatus?: "ok" | "failed" | null;
};

function setup(options: Options = {}) {
  const members = [
    ...(options.thresh === null ? [] : [{ key: PROPOSER, permissions: options.thresh ?? 1 }]),
    { key: MEMBER, permissions: 7 },
    { key: RICH_MEMBER, permissions: 7 },
  ];
  const state: DecodedMultisigState = { threshold: 2, transactionIndex: 4, staleTransactionIndex: 0, rentCollector: null, members };
  const proposals = { ...options.proposals };
  const balances: Record<string, number> = { [PROPOSER]: options.proposerLamports ?? SOL / 50, [MEMBER]: SOL / 100, [RICH_MEMBER]: 3 * SOL };
  const reader: SquadsReader = {
    readMultisig: vi.fn(async () => state),
    lamports: vi.fn(async (address: string) => balances[address] ?? 10 * SOL),
    readProposal: vi.fn(async (_m: string, index: number) => (index in proposals ? proposals[index] : { status: "Active" as const, approvals: 0, rejections: 0 })),
    transactionCreator: vi.fn(async () => options.creator ?? MEMBER),
    vaultMemo: vi.fn(async () => null),
    tokenBalance: vi.fn(async () => BigInt(15_000_000)),
    lookupTables: vi.fn(async () => [recordedAlt()]),
    signatureStatus: vi.fn(async () => options.signatureStatus ?? null),
  };
  const sender = { proposer: PROPOSER, send: vi.fn(async (plan: DraftPlan) => ({ signature: `sig-${plan.transactionIndex}` })), confirm: vi.fn(async () => {}) };
  const store = memoryDraftStore();
  const quotes = options.quotes === undefined ? "ok" : options.quotes;
  const simulateVaultAs = vi.fn(async (): Promise<Simulation> => ({ ok: true, error: null, logs: [], unitsConsumed: 120_000 }));
  const deps: DraftDeps = {
    reader,
    sender: options.noKey ? null : sender,
    store,
    destination: "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx",
    jupiter: quotes === null ? null : createJupiterClient({ fetch: fakeJupiter(quotes).fetch }),
    simulateVaultAs,
    now: () => Date.parse("2026-12-04T14:07:31Z"),
  };
  return { deps, sender, store, simulateVaultAs, reader };
}

describe("draftVote suggests instead of refusing where Thresh can't create the vote (Level 1)", () => {
  const cases: [string, Options][] = [
    ["(a) Thresh's key is not a member of the Squads", { thresh: null }],
    ["(a) Thresh's key is a member without Propose", { thresh: 0 }],
    ["(b) the server has no proposer key for mainnet", { noKey: true }],
    ["(c) Thresh's key is under the mainnet minimum balance", { proposerLamports: SOL / 200 }],
  ];
  for (const [name, options] of cases) {
    it(`${name}: a suggestion is stored (no transaction index, nothing sent)`, async () => {
      const { deps, sender, store } = setup(options);
      const outcome = await draftVote(deps, MAINNET, RULE, HOLDINGS);
      expect(outcome.status).toBe("suggested");
      expect(sender.send).not.toHaveBeenCalled();
      expect(store.rows).toHaveLength(1);
      const [row] = store.rows;
      expect(row).toMatchObject({ status: "suggested", ruleId: RULE_ID, treasuryId: MAINNET.id, multisig: CHECK_MULTISIG, transactionIndex: null, proposalPda: null, signature: null, createdBy: null });
      expect(row.suggestion).toMatchObject({
        ruleText: RULE.ruleText,
        now: RULE.now,
        sell: { mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9 },
        buy: { mint: USDC.mint, symbol: "USDC", decimals: 6 },
        quotedAt: Date.parse("2026-12-04T14:07:31Z"),
      });
      expect(BigInt(row.suggestion!.sell.amountRaw)).toBeGreaterThan(BigInt(0));
      expect(row.suggestion!.memo).toContain("(Jupiter quote 2026-12-04 14:07 UTC).");
      if (outcome.status !== "suggested") return;
      expect(outcome.suggestion).toMatchObject({ suggestionId: row.id, ruleId: RULE_ID, network: "mainnet", vault: CHECK_VAULT, path: `/t/${CHECK_VAULT}/votes/${row.id}` });
      expect(outcome.suggestion.sell).toMatch(/ SOL$/);
    });
  }

  it("simulates the swap from the vault with the Squad's member holding the most SOL as fee payer, never Thresh's key", async () => {
    const { deps, simulateVaultAs } = setup({ noKey: true });
    await draftVote(deps, MAINNET, RULE, HOLDINGS);
    expect(simulateVaultAs).toHaveBeenCalled();
    for (const call of simulateVaultAs.mock.calls as unknown as [DraftPlan, string][]) expect(call[1]).toBe(RICH_MEMBER);
  });

  it("where Thresh can propose, drafting is unchanged: the vote is created and nothing is suggested", async () => {
    const { deps, sender, store } = setup();
    expect((await draftVote(deps, MAINNET, RULE, HOLDINGS)).status).toBe("drafted");
    expect(sender.send).toHaveBeenCalledOnce();
    expect(store.rows.every((r) => r.status !== "suggested")).toBe(true);
  });

  it("an open suggestion counts as the rule's open vote even once Thresh could draft (its key topped up): nothing is sent", async () => {
    const low = setup({ proposerLamports: SOL / 200 });
    const first = await draftVote(low.deps, MAINNET, RULE, HOLDINGS);
    vi.mocked(low.deps.reader.lamports).mockImplementation(async () => SOL);
    const again = await draftVote(low.deps, MAINNET, RULE, HOLDINGS);
    expect(again.status).toBe("already_open");
    expect("suggestion" in again && first.status === "suggested" && again.suggestion.suggestionId === first.suggestion.suggestionId).toBe(true);
    expect(low.sender.send).not.toHaveBeenCalled();
  });

  it("a key that can vote or execute stays a refusal", async () => {
    const { deps, store } = setup({ thresh: 7 });
    expect((await draftVote(deps, MAINNET, RULE, HOLDINGS)).status).toBe("refused");
    expect(store.rows).toHaveLength(0);
  });

  it("devnet is unchanged: no key is still a refusal", async () => {
    const { deps, store } = setup({ noKey: true });
    const outcome = await draftVote(deps, { ...MAINNET, network: "devnet" }, RULE, HOLDINGS);
    expect(outcome.status).toBe("refused");
    expect(store.rows).toHaveLength(0);
  });

  it("a memo-only plan (no swap fits) stays a refusal, with the reason", async () => {
    const { deps, store } = setup({ noKey: true, quotes: "high_impact" });
    const outcome = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    expect(outcome.status === "refused" && outcome.reason).toContain("Thresh found no swap to suggest instead");
    expect(store.rows).toHaveLength(0);
  });

  it("one suggestion per rule: a repeat call returns the open one unchanged as already_open", async () => {
    const { deps, store } = setup({ noKey: true });
    const first = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    const second = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    expect(second.status).toBe("already_open");
    expect(first.status === "suggested" && "suggestion" in second && second.suggestion.suggestionId).toBe(first.status === "suggested" && first.suggestion.suggestionId);
    expect(store.rows.filter((r) => r.status === "suggested")).toHaveLength(1);
  });

  it("once its rule read not broken (the watch closed it), the next break writes a new suggestion", async () => {
    const { deps, store } = setup({ noKey: true });
    const first = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    await store.closeSuggestions(MAINNET.id, [RULE_ID]);
    const next = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    expect(next.status).toBe("suggested");
    expect(next.status === "suggested" && first.status === "suggested" && next.suggestion.suggestionId !== first.suggestion.suggestionId).toBe(true);
    expect(store.rows.map((r) => r.status).sort()).toEqual(["closed", "suggested"]);
  });

  it("a proposal a member created from it, still open, is returned as already_open (its draft)", async () => {
    const { deps, store } = setup({ noKey: true });
    await draftVote(deps, MAINNET, RULE, HOLDINGS);
    const row = store.rows[0];
    Object.assign(row, { status: "submitted", transactionIndex: 5, proposalPda: "pda-5", signature: "member-sig", createdBy: MEMBER });
    const outcome = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    expect(outcome).toMatchObject({ status: "already_open", draft: { transactionIndex: 5, signature: "member-sig" } });
  });

  const PREPARED_AT = { member: MEMBER, transactionIndex: 5, transaction: "x" };
  const claimed = (row: ReturnType<typeof memoryDraftStore>["rows"][number], expiresAt: string) =>
    Object.assign(row, { status: "pending", transactionIndex: 5, proposalPda: "pda-5", createdBy: MEMBER, signature: "member-sig", prepared: { ...PREPARED_AT, expiresAt: Date.parse(expiresAt) } });

  it("a member's create still in flight (its signature not confirmed yet) blocks a second one", async () => {
    const { deps, store, reader } = setup({ noKey: true, proposals: { 5: null } });
    await draftVote(deps, MAINNET, RULE, HOLDINGS);
    claimed(store.rows[0], "2026-12-04T14:07:00Z");
    expect(await draftVote(deps, MAINNET, RULE, HOLDINGS)).toEqual({ status: "refused", reason: IN_FLIGHT_LINE });
    expect(reader.signatureStatus).toHaveBeenCalledWith("member-sig");
  });

  it("a member's create whose exact signature confirmed successful becomes a submitted draft", async () => {
    const { deps, store } = setup({ noKey: true, signatureStatus: "ok" });
    await draftVote(deps, MAINNET, RULE, HOLDINGS);
    claimed(store.rows[0], "2026-12-04T14:07:00Z");
    const outcome = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    expect(store.rows[0]).toMatchObject({ status: "submitted", signature: "member-sig", createdBy: MEMBER });
    expect(outcome).toMatchObject({ status: "already_open", draft: { transactionIndex: 5 } });
  });

  it("a member's create that failed on chain returns to suggested at once", async () => {
    const { deps, store } = setup({ noKey: true, signatureStatus: "failed" });
    await draftVote(deps, MAINNET, RULE, HOLDINGS);
    claimed(store.rows[0], "2026-12-04T14:07:00Z");
    const outcome = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    expect(store.rows[0]).toMatchObject({ status: "suggested", transactionIndex: null, signature: null, createdBy: null });
    expect(outcome.status).toBe("already_open");
  });

  it("another transaction at the reserved index, even one the same member made elsewhere, is never recorded as the suggestion: back to suggested once the signed one can't land", async () => {
    // A proposal exists at index 5, created by the same member, but the saved signature never confirmed.
    const { deps, store } = setup({ noKey: true, creator: MEMBER, signatureStatus: null });
    const first = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    claimed(store.rows[0], "2026-12-04T14:07:00Z");
    // Its blockhash may still land: in flight, not recorded.
    expect(await draftVote(deps, MAINNET, RULE, HOLDINGS)).toEqual({ status: "refused", reason: IN_FLIGHT_LINE });
    expect(store.rows[0].status).toBe("pending");
    // Past the prepared build's expiry + the pending window: it can't land any more.
    claimed(store.rows[0], "2026-12-04T14:04:00Z");
    const outcome = await draftVote(deps, MAINNET, RULE, HOLDINGS);
    expect(store.rows[0]).toMatchObject({ status: "suggested", transactionIndex: null, proposalPda: null, signature: null, createdBy: null });
    expect(outcome.status === "already_open" && "suggestion" in outcome && first.status === "suggested" && outcome.suggestion.suggestionId === first.suggestion.suggestionId).toBe(true);
  });

  it("a settle that read an attempt already replaced by a retry is superseded: the retry stays in flight, untouched", async () => {
    const { deps, store } = setup({ noKey: true, signatureStatus: "failed" });
    await draftVote(deps, MAINNET, RULE, HOLDINGS);
    const row = store.rows[0];
    claimed(row, "2026-12-04T14:07:00Z");
    const stale = { ...row, signature: "attempt-A", transactionIndex: 5, proposalPda: "pda-5" };
    Object.assign(row, { signature: "attempt-B" });
    vi.spyOn(store, "pendingForRule").mockResolvedValueOnce(stale);
    expect(await draftVote(deps, MAINNET, RULE, HOLDINGS)).toEqual({ status: "refused", reason: IN_FLIGHT_LINE });
    expect(row).toMatchObject({ status: "pending", signature: "attempt-B", createdBy: MEMBER });
  });
});
