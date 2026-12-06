import { describe, expect, it, vi } from "vitest";

import { IN_FLIGHT_LINE, PENDING_EXPIRY_MS, checkDraftAvailability, draftVote, type DraftDeps, type DraftTreasury } from "@/features/vote-drafts/application/draft-vote";
import { DraftTransactionError } from "@/features/vote-drafts/data/draft-errors";
import { memoryDraftStore, type DraftStore, type StoredDraft } from "@/features/vote-drafts/data/squad-draft-repository";
import type { DraftPlan, SquadsReader } from "@/features/vote-drafts/data/squads-chain";
import type { DecodedMultisigState } from "@/features/treasury/data/solana/squads";
import type { BrokenRuleInput } from "@/features/vote-drafts/domain/broken-rule";
import { CANNOT_PROPOSE_LINE, MAINNET_READ_ONLY_LINE } from "@/features/vote-drafts/domain/proposer-permission";
import { NATIVE_SOL_ADDRESS } from "@/features/treasury/domain/coin-mints";
import { createJupiterClient } from "@/features/vote-drafts/data/jupiter-client";
import { USDC, type HoldingsView } from "@/features/vote-drafts/domain/swap-plan";
import type { ProposalState } from "@/features/vote-drafts/domain/vote-draft";

import { CHECK_MULTISIG, CHECK_VAULT, fakeJupiter, recordedAlt, type QuoteAnswer } from "../jupiter-fixtures";

const DEMO = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const PROPOSER = "4Bdm9XBxe9RJqEUdskBuhvEuH9nmHd4oZedh3oKYwucg";
const DESTINATION = "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx";
const DEMO_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const TREASURY: DraftTreasury = { id: "0b8f8d9e-5a37-4a0f-9a4f-8f8f9b3c1a11", network: "devnet", address: DEMO_VAULT, multisig: DEMO };
const RULE_ID = "a2f3c4d5-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
const RULE: BrokenRuleInput = { ruleId: RULE_ID, ruleText: "Keep SOL under 40%", now: "SOL 60%", shareCap: { coin: "SOL", sharePct: 60, limitPct: 40 } };
const SOL = 1_000_000_000;

/** The real check Squad on mainnet, where Thresh is Initiate-only (brief, 2026-12-04). */
const MAINNET: DraftTreasury = { id: "1c9e7f2a-3b4d-4e5f-8a6b-7c8d9e0f1a2b", network: "mainnet", address: CHECK_VAULT, multisig: CHECK_MULTISIG };
const STABLE_RULE: BrokenRuleInput = { ruleId: RULE_ID, ruleText: "Keep at least 30% in stablecoins", now: "20.1%", shareCap: null, stableFloor: { sharePct: 20.1, minPct: 30 } };
/** The check vault as read on 2026-12-04: about 0.015 SOL and 0.25 USDC. */
const HOLDINGS: HoldingsView = {
  totalValueUsd: 1.24,
  positions: [
    { mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9, amountRaw: BigInt(15_000_000), valueUsd: 0.99, stable: false },
    { mint: USDC.mint, symbol: "USDC", decimals: 6, amountRaw: BigInt(250_000), valueUsd: 0.25, stable: true },
  ],
};

const state = (permissions: number, transactionIndex = 4): DecodedMultisigState => ({
  threshold: 2,
  transactionIndex,
  staleTransactionIndex: 0,
  rentCollector: null,
  members: [
    { key: PROPOSER, permissions },
    { key: "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q", permissions: 7 },
  ],
});

/** A store holding one earlier draft for the rule. */
async function storeWith(row: Partial<StoredDraft> & Pick<StoredDraft, "transactionIndex" | "status">) {
  const store = memoryDraftStore();
  store.rows.push({ id: "earlier", treasuryId: TREASURY.id, ruleId: RULE_ID, multisig: DEMO, proposalPda: "p", signature: "old", createdAt: new Date(), suggestion: null, createdBy: null, prepared: null, ...row });
  return store;
}

type SetupOptions = {
  permissions?: number;
  vault?: number;
  /** Thresh's own SOL (it pays mainnet rent and fees). */
  proposerLamports?: number;
  proposals?: Record<number, ProposalState | null>;
  store?: DraftStore;
  /** Mainnet: what the fake Jupiter answers quotes with (recorded answers); null for no Jupiter. */
  quotes?: QuoteAnswer | null;
};

function setup(options: SetupOptions = {}) {
  const proposals = { ...options.proposals };
  const sent: DraftPlan[] = [];
  const reader: SquadsReader = {
    readMultisig: vi.fn(async () => state(options.permissions ?? 1)),
    lamports: vi.fn(async (address: string) => (address === PROPOSER ? (options.proposerLamports ?? SOL / 50) : (options.vault ?? 10 * SOL))),
    readProposal: vi.fn(async (_m: string, index: number) => (index in proposals ? proposals[index] : { status: "Active" as const, approvals: 0, rejections: 0 })),
    transactionCreator: vi.fn(async () => PROPOSER),
    vaultMemo: vi.fn(async (_m: string, index: number) => sent.find((p) => p.transactionIndex === index)?.memo ?? null),
    tokenBalance: vi.fn(async () => BigInt(15_000_000)),
    lookupTables: vi.fn(async () => [recordedAlt()]),
    signatureStatus: vi.fn(async () => null),
  };
  const sender = {
    proposer: PROPOSER,
    send: vi.fn(async (plan: DraftPlan) => {
      sent.push(plan);
      return { signature: `sig-${plan.transactionIndex}` };
    }),
    confirm: vi.fn(async () => {}),
  };
  // Every store in these tests is (or spreads) a memory store, so its rows can be read.
  const store = (options.store ?? memoryDraftStore()) as ReturnType<typeof memoryDraftStore>;
  const quotes = options.quotes === undefined ? "ok" : options.quotes;
  const jupiter = quotes === null ? null : createJupiterClient({ fetch: fakeJupiter(quotes).fetch });
  const deps: DraftDeps = { reader, sender, store, destination: DESTINATION, jupiter, now: () => Date.parse("2026-12-04T14:07:31Z") };
  return { deps, reader, sender, sent, store };
}

describe("checkDraftAvailability", () => {
  it("mainnet: available where Thresh can propose and nothing more, read on chain", async () => {
    const { deps, reader } = setup();
    expect(await checkDraftAvailability(deps, MAINNET)).toEqual({ available: true, threshold: 2, voters: 1, transactionIndex: 4 });
    expect(reader.readMultisig).toHaveBeenCalledWith(CHECK_MULTISIG);
  });

  it("mainnet: anywhere else it stays read-only, with the reason", async () => {
    const { deps } = setup({ permissions: 1 | 2 });
    const result = await checkDraftAvailability(deps, MAINNET);
    expect(!result.available && result.reason).toMatch(new RegExp(`^${MAINNET_READ_ONLY_LINE}\\. `));
    const noSquad = await checkDraftAvailability(deps, { ...MAINNET, multisig: null });
    expect(!noSquad.available && noSquad.reason).toBe(`${MAINNET_READ_ONLY_LINE}. ${CANNOT_PROPOSE_LINE}: this treasury is not a Squads vault.`);
  });

  it("a treasury with no multisig cannot get votes", async () => {
    const { deps } = setup();
    const result = await checkDraftAvailability(deps, { ...TREASURY, multisig: null });
    expect(!result.available && result.reason).toContain(CANNOT_PROPOSE_LINE);
  });

  it("a treasury that is not the multisig's vault 0 cannot get votes", async () => {
    const { deps, reader } = setup();
    const result = await checkDraftAvailability(deps, { ...TREASURY, address: DESTINATION });
    expect(!result.available && result.reason).toMatch(/main vault/);
    expect(reader.readMultisig).not.toHaveBeenCalled();
  });

  it("no proposer key on the server: unavailable", async () => {
    const { deps } = setup();
    const result = await checkDraftAvailability({ ...deps, sender: null }, TREASURY);
    expect(result.available).toBe(false);
  });

  it("no Squads multisig at the address: unavailable", async () => {
    const { deps, reader } = setup();
    vi.mocked(reader.readMultisig).mockResolvedValueOnce(null);
    const result = await checkDraftAvailability(deps, TREASURY);
    expect(!result.available && result.reason).toContain(CANNOT_PROPOSE_LINE);
  });

  it("available with Initiate only", async () => {
    const { deps } = setup();
    expect(await checkDraftAvailability(deps, TREASURY)).toEqual({ available: true, threshold: 2, voters: 1, transactionIndex: 4 });
  });
});

describe("draftVote", () => {
  it("drafts at the next transaction index, sized from the share cap, with the reason as memo", async () => {
    const { deps, sent, store } = setup();
    const outcome = await draftVote(deps, TREASURY, RULE);

    expect(outcome.status).toBe("drafted");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ multisig: DEMO, transactionIndex: 5, vaultIndex: 0, action: { kind: "transfer", destination: DESTINATION }, memo: "Thresh draft: Keep SOL under 40% broke: SOL 60%" });
    expect(sent[0].action.kind === "transfer" && sent[0].action.lamports).toBe(Math.ceil((10 * SOL * 0.2) / (0.6 * 0.6)));
    if (outcome.status !== "drafted") return;
    expect(outcome.draft).toMatchObject({
      ruleId: RULE_ID,
      network: "devnet",
      transactionIndex: 5,
      signature: "sig-5",
      explorerUrl: "https://explorer.solana.com/tx/sig-5?cluster=devnet",
      squadsUrl: null,
      swap: null,
      action: null,
      threshold: 2,
      proposal: { status: "Active", approvals: 0, rejections: 0 },
      transfer: { basis: "share_cap", destination: DESTINATION },
    });
    expect(await store.latestSubmittedForRule(TREASURY.id, RULE_ID)).toMatchObject({ transactionIndex: 5, signature: "sig-5", proposalPda: outcome.draft.proposalPda, status: "submitted" });
  });

  it.each([
    ["Initiate + Vote", 1 | 2],
    ["Initiate + Execute", 1 | 4],
    ["all permissions", 7],
    ["no Initiate", 0],
  ])("refuses with %s and sends nothing", async (_label, permissions) => {
    const { deps, sender } = setup({ permissions });
    const outcome = await draftVote(deps, TREASURY, RULE);
    expect(outcome.status).toBe("refused");
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("refuses when the vault has no SOL", async () => {
    const { deps, sender } = setup({ vault: 0 });
    expect((await draftVote(deps, TREASURY, RULE)).status).toBe("refused");
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("returns the open draft instead of drafting the same rule again", async () => {
    const { deps, sender } = setup();
    const first = await draftVote(deps, TREASURY, RULE);
    const second = await draftVote(deps, TREASURY, RULE);
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(second.status).toBe("already_open");
    if (first.status !== "drafted" || second.status !== "already_open" || !("draft" in second)) return;
    expect(second.draft).toMatchObject({ transactionIndex: 5, signature: "sig-5", proposalPda: first.draft.proposalPda, proposal: { status: "Active" } });
  });

  it("drafts again once the earlier vote is closed (executed, rejected, cancelled)", async () => {
    for (const status of ["Executed", "Rejected", "Cancelled"] as const) {
      const store = await storeWith({ transactionIndex: 3, status: "submitted" });
      const { deps, sender } = setup({ store, proposals: { 3: { status, approvals: 2, rejections: 0 } } });
      expect((await draftVote(deps, TREASURY, RULE)).status).toBe("drafted");
      expect(sender.send).toHaveBeenCalledTimes(1);
    }
  });

  it("an approved vote not yet executed still counts as open: no second swap that could oversell", async () => {
    for (const status of ["Draft", "Active", "Approved", "Executing"] as const) {
      const store = await storeWith({ transactionIndex: 3, status: "submitted" });
      const { deps, sender } = setup({ store, proposals: { 3: { status, approvals: status === "Approved" || status === "Executing" ? 2 : 0, rejections: 0 } } });
      const outcome = await draftVote(deps, TREASURY, RULE);
      expect(outcome.status, status).toBe("already_open");
      expect(outcome.status === "already_open" && "draft" in outcome && outcome.draft.proposal?.status).toBe(status);
      expect(sender.send).not.toHaveBeenCalled();
    }
  });

  it("a different rule is not blocked by another rule's open draft", async () => {
    const { deps, sender } = setup();
    await draftVote(deps, TREASURY, RULE);
    await draftVote(deps, TREASURY, { ...RULE, ruleId: "b2f3c4d5-6e7f-4a8b-9c0d-1e2f3a4b5c6d" });
    expect(sender.send).toHaveBeenCalledTimes(2);
  });

  it("does not draft when the earlier draft's status cannot be read", async () => {
    const store = await storeWith({ transactionIndex: 3, status: "submitted" });
    const { deps, reader, sender } = setup({ store });
    vi.mocked(reader.readProposal).mockRejectedValueOnce(new Error("rpc down"));
    await expect(draftVote(deps, TREASURY, RULE)).rejects.toThrow("rpc down");
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("a draft with no rule is never blocked (the draft-check)", async () => {
    const { deps, sender } = setup();
    await draftVote(deps, TREASURY, { ...RULE, ruleId: null });
    await draftVote(deps, TREASURY, { ...RULE, ruleId: null });
    expect(sender.send).toHaveBeenCalledTimes(2);
  });

  it("a draft whose row could not be marked submitted is still shown, and is not drafted twice", async () => {
    const store = memoryDraftStore();
    const failing: DraftStore = { ...store, markSubmitted: vi.fn(async () => Promise.reject(new Error("db down"))) };
    const { deps, sender } = setup({ store: failing });
    const onStoreFailure = vi.fn();
    expect((await draftVote({ ...deps, onStoreFailure }, TREASURY, RULE)).status).toBe("drafted");
    expect(onStoreFailure).toHaveBeenCalledOnce();
    // The intent (index 5, its proposal) was stored before sending: the retry settles it from chain.
    expect(store.rows[0]).toMatchObject({ status: "pending", transactionIndex: 5, signature: "sig-5" });
    const retry = await draftVote({ ...deps, store }, TREASURY, RULE);
    expect(retry.status).toBe("already_open");
    expect(sender.send).toHaveBeenCalledTimes(1);
    expect(store.rows[0].status).toBe("submitted");
  });

  it("a failed read-back leaves the proposal unknown, not the draft failed", async () => {
    const { deps, reader } = setup();
    vi.mocked(reader.readProposal).mockRejectedValueOnce(new Error("rpc down"));
    const outcome = await draftVote(deps, TREASURY, { ...RULE, ruleId: null });
    expect(outcome.status === "drafted" && outcome.draft.proposal).toBeNull();
  });
});

describe("draftVote: one vote per rule, even across failures", () => {
  it("two concurrent requests for the same rule send once (the reservation decides)", async () => {
    const { deps, sender } = setup({ proposals: { 5: null } });
    const [a, b] = await Promise.all([draftVote(deps, TREASURY, RULE), draftVote(deps, TREASURY, RULE)]);
    expect([a.status, b.status].sort()).toEqual(["drafted", "refused"]);
    expect([a, b].find((o) => o.status === "refused")).toEqual({ status: "refused", reason: IN_FLIGHT_LINE });
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it("a request arriving while a draft is still confirming does not send again", async () => {
    const { deps, sender } = setup({ proposals: { 5: null } });
    let release!: () => void;
    vi.mocked(sender.confirm).mockImplementationOnce(() => new Promise<void>((r) => (release = r)));
    const first = draftVote(deps, TREASURY, RULE);
    await vi.waitFor(() => expect(sender.confirm).toHaveBeenCalledTimes(1));
    expect(await draftVote(deps, TREASURY, RULE)).toEqual({ status: "refused", reason: IN_FLIGHT_LINE });
    release();
    expect((await first).status).toBe("drafted");
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it("stores the intent before sending: index and proposal are reserved first", async () => {
    const { deps, store, sender } = setup();
    vi.mocked(sender.send).mockImplementationOnce(async (plan) => {
      expect(store.rows).toEqual([expect.objectContaining({ status: "pending", transactionIndex: plan.transactionIndex, signature: null })]);
      return { signature: "sig-5" };
    });
    await draftVote(deps, TREASURY, RULE);
    expect(store.rows[0]).toMatchObject({ status: "submitted", signature: "sig-5" });
  });

  it("a send refused before landing frees the rule", async () => {
    const { deps, sender, store } = setup();
    vi.mocked(sender.send).mockRejectedValueOnce(new DraftTransactionError("send failed: x", null, "failed"));
    await expect(draftVote(deps, TREASURY, RULE)).rejects.toThrow("send failed");
    expect(store.rows[0].status).toBe("failed");
    expect((await draftVote(deps, TREASURY, RULE)).status).toBe("drafted");
  });

  it("a confirmation timeout stays tracked: no second draft while it may still land, settled from chain later", async () => {
    const now = Date.parse("2026-12-04T12:00:00Z");
    const { deps, sender, store, reader } = setup({ proposals: { 5: null } });
    const clocked = { ...deps, now: () => now };
    vi.mocked(sender.confirm).mockRejectedValueOnce(new DraftTransactionError("not confirmed", "sig-5", "unknown"));
    store.rows.length = 0;
    const realReserve = store.reserve;
    store.reserve = async (d) => {
      const row = await realReserve(d);
      if (row) store.rows[store.rows.length - 1].createdAt = new Date(now);
      return row;
    };
    await expect(draftVote(clocked, TREASURY, RULE)).rejects.toThrow("not confirmed");
    expect(store.rows[0]).toMatchObject({ status: "pending", signature: "sig-5" });

    // Not on chain yet and not expired: still in flight.
    expect(await draftVote(clocked, TREASURY, RULE)).toEqual({ status: "refused", reason: IN_FLIGHT_LINE });
    // It landed after all: the next request finds it, marks it submitted and returns it.
    vi.mocked(reader.readProposal).mockImplementation(async () => ({ status: "Active", approvals: 0, rejections: 0 }));
    const found = await draftVote(clocked, TREASURY, RULE);
    expect(found.status).toBe("already_open");
    expect(store.rows[0].status).toBe("submitted");
    expect(sender.send).toHaveBeenCalledTimes(1);
  });

  it("an unconfirmed draft that never landed is marked failed once its send has expired", async () => {
    let now = Date.parse("2026-12-04T12:00:00Z");
    const store = await storeWith({ transactionIndex: 5, status: "pending", signature: "sig-5", createdAt: new Date(now) });
    const { deps, sender } = setup({ store, proposals: { 5: null } });
    now += PENDING_EXPIRY_MS + 1;
    const outcome = await draftVote({ ...deps, now: () => now }, TREASURY, RULE);
    expect(store.rows[0].status).toBe("failed");
    expect(outcome.status).toBe("drafted");
    expect(sender.send).toHaveBeenCalledOnce();
  });

  it("a pending index taken by someone else's proposal is not mistaken for Thresh's", async () => {
    const store = await storeWith({ transactionIndex: 4, status: "pending", signature: null });
    const { deps, reader, sender } = setup({ store });
    vi.mocked(reader.transactionCreator).mockResolvedValueOnce("EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q");
    expect((await draftVote(deps, TREASURY, RULE)).status).toBe("drafted");
    expect(store.rows[0].status).toBe("failed");
    expect(sender.send).toHaveBeenCalledOnce();
  });
});

describe("draftVote on mainnet: a Jupiter swap inside the vault (recorded Jupiter answers, 2026-12-04)", () => {
  it("drafts the swap, linked to mainnet Explorer and the Squads app", async () => {
    const { deps, sent, sender } = setup();
    const outcome = await draftVote(deps, MAINNET, STABLE_RULE, HOLDINGS);

    expect(outcome.status).toBe("drafted");
    expect(sender.send).toHaveBeenCalledOnce();
    expect(sent[0]).toMatchObject({ multisig: CHECK_MULTISIG, transactionIndex: 5, vaultIndex: 0, action: { kind: "swap" } });
    if (outcome.status !== "drafted") return;
    expect(outcome.draft).toMatchObject({
      network: "mainnet",
      explorerUrl: "https://explorer.solana.com/tx/sig-5",
      squadsUrl: `https://app.squads.so/squads/${CHECK_VAULT}/transactions`,
      transfer: null,
      action: "swap",
      swap: { receive: "0.59401 USDC", minimumReceive: "0.58807 USDC", slippageBps: 100, sizing: "direct" },
    });
    expect(outcome.draft.memo).toContain("(Jupiter quote 2026-12-04 14:07 UTC).");
  });

  it("returns the open vote, read back from chain as a swap, instead of drafting the rule again", async () => {
    const { deps, sender } = setup();
    await draftVote(deps, MAINNET, STABLE_RULE, HOLDINGS);
    const second = await draftVote(deps, MAINNET, STABLE_RULE, HOLDINGS);
    expect(sender.send).toHaveBeenCalledOnce();
    expect(second).toMatchObject({ status: "already_open", draft: { network: "mainnet", action: "swap", transactionIndex: 5 } });
  });

  it("a refused swap (price impact over 3%) still drafts the vote, memo-only", async () => {
    const { deps, sent } = setup({ quotes: "high_impact" });
    const outcome = await draftVote(deps, MAINNET, STABLE_RULE, HOLDINGS);
    expect(sent[0].action).toEqual({ kind: "memo" });
    expect(outcome).toMatchObject({ status: "drafted", draft: { action: "memo", swap: null, transfer: null } });
    expect(outcome.status === "drafted" && outcome.draft.memo).toContain("over the 3% limit");
  });

  it("under 0.01 SOL for rent and fees, Thresh suggests the vote instead (Level 1) and sends nothing", async () => {
    const { deps, sender } = setup({ proposerLamports: SOL / 200 });
    const outcome = await draftVote(deps, MAINNET, STABLE_RULE, HOLDINGS);
    expect(outcome.status).toBe("suggested");
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("refuses without Jupiter, and sends nothing", async () => {
    const { deps, sender } = setup({ quotes: null });
    expect((await draftVote(deps, MAINNET, STABLE_RULE, HOLDINGS)).status).toBe("refused");
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("refuses where Thresh may also vote, and sends nothing", async () => {
    const { deps, sender } = setup({ permissions: 7 });
    const outcome = await draftVote(deps, MAINNET, STABLE_RULE, HOLDINGS);
    expect(outcome.status === "refused" && outcome.reason).toMatch(/^mainnet: read-only\. /);
    expect(sender.send).not.toHaveBeenCalled();
  });

  it("devnet never swaps: the stand-in transfer, with no Jupiter call", async () => {
    const { deps, sent } = setup();
    const quote = vi.spyOn(deps.jupiter!, "quote");
    await draftVote(deps, TREASURY, STABLE_RULE, HOLDINGS);
    expect(sent[0].action.kind).toBe("transfer");
    expect(quote).not.toHaveBeenCalled();
  });
});
