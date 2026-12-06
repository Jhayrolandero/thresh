import { describe, expect, it, vi } from "vitest";

import { IN_FLIGHT_LINE, PENDING_EXPIRY_MS, checkDraftAvailability, settlePending, suggestVote, type DraftDeps, type DraftTreasury } from "@/features/vote-drafts/application/draft-vote";
import { memoryDraftStore, type StoredDraft } from "@/features/vote-drafts/data/squad-draft-repository";
import type { SquadsReader } from "@/features/vote-drafts/data/squads-chain";
import type { DecodedMultisigState } from "@/features/treasury/data/solana/squads";
import type { BrokenRuleInput } from "@/features/vote-drafts/domain/broken-rule";
import { MAINNET_ONLY_LINE } from "@/features/vote-drafts/domain/vote-suggestion";
import { NATIVE_SOL_ADDRESS } from "@/features/treasury/domain/coin-mints";
import { createJupiterClient } from "@/features/vote-drafts/data/jupiter-client";
import { USDC, type HoldingsView } from "@/features/vote-drafts/domain/swap-plan";
import type { ProposalState } from "@/features/vote-drafts/domain/vote-draft";

import { CHECK_MULTISIG, CHECK_VAULT, fakeJupiter, recordedAlt } from "../jupiter-fixtures";

const OTHER = "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx";
const MEMBER = "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q";
const RULE_ID = "a2f3c4d5-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
const SOL = 1_000_000_000;

/** The real check Squad on mainnet. */
const MAINNET: DraftTreasury = { id: "1c9e7f2a-3b4d-4e5f-8a6b-7c8d9e0f1a2b", network: "mainnet", address: CHECK_VAULT, multisig: CHECK_MULTISIG };
const RULE: BrokenRuleInput = { ruleId: RULE_ID, ruleText: "Keep at least 30% in stablecoins", now: "20.1%", shareCap: null, stableFloor: { sharePct: 20.1, minPct: 30 } };
/** The check vault as read on 2026-12-04: about 0.015 SOL and 0.25 USDC. */
const HOLDINGS: HoldingsView = {
  totalValueUsd: 1.24,
  positions: [
    { mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9, amountRaw: BigInt(15_000_000), valueUsd: 0.99, stable: false },
    { mint: USDC.mint, symbol: "USDC", decimals: 6, amountRaw: BigInt(250_000), valueUsd: 0.25, stable: true },
  ],
};

const state: DecodedMultisigState = { threshold: 2, transactionIndex: 4, staleTransactionIndex: 0, rentCollector: null, members: [{ key: MEMBER, permissions: 7 }] };

/** A store holding one earlier row for the rule. */
function storeWith(row: Partial<StoredDraft> & Pick<StoredDraft, "transactionIndex" | "status">) {
  const store = memoryDraftStore();
  store.rows.push({ id: "earlier", treasuryId: MAINNET.id, ruleId: RULE_ID, multisig: CHECK_MULTISIG, proposalPda: "p", signature: "old", createdAt: new Date(), suggestion: null, createdBy: MEMBER, prepared: null, ...row });
  return store;
}

function setup(options: { store?: ReturnType<typeof memoryDraftStore>; proposals?: Record<number, ProposalState | null> } = {}) {
  const proposals = { ...options.proposals };
  const reader: SquadsReader = {
    readMultisig: vi.fn(async () => state),
    lamports: vi.fn(async () => 10 * SOL),
    readProposal: vi.fn(async (_m: string, index: number) => (index in proposals ? proposals[index] : { status: "Active" as const, approvals: 0, rejections: 0 })),
    transactionCreator: vi.fn(async () => MEMBER),
    vaultMemo: vi.fn(async () => null),
    tokenBalance: vi.fn(async () => BigInt(15_000_000)),
    lookupTables: vi.fn(async () => [recordedAlt()]),
    signatureStatus: vi.fn(async () => null),
  };
  const store = options.store ?? memoryDraftStore();
  const deps: DraftDeps = { reader, store, jupiter: createJupiterClient({ fetch: fakeJupiter("ok").fetch }), now: () => Date.parse("2026-12-04T14:07:31Z") };
  return { deps, reader, store };
}

describe("checkDraftAvailability", () => {
  it("available on a mainnet Squads whose vault 0 is the treasury, read on chain", async () => {
    const { deps, reader } = setup();
    expect(await checkDraftAvailability(deps, MAINNET)).toEqual({ available: true, threshold: 2, voters: 1, transactionIndex: 4 });
    expect(reader.readMultisig).toHaveBeenCalledWith(CHECK_MULTISIG);
  });

  it("devnet: drafting is mainnet only, said before any read", async () => {
    const { deps, reader } = setup();
    expect(await checkDraftAvailability(deps, { ...MAINNET, network: "devnet" })).toEqual({ available: false, reason: MAINNET_ONLY_LINE });
    expect(reader.readMultisig).not.toHaveBeenCalled();
  });

  it("a treasury with no multisig cannot get votes", async () => {
    const { deps } = setup();
    const result = await checkDraftAvailability(deps, { ...MAINNET, multisig: null });
    expect(!result.available && result.reason).toMatch(/not one/);
  });

  it("a treasury that is not the multisig's vault 0 cannot get votes", async () => {
    const { deps, reader } = setup();
    const result = await checkDraftAvailability(deps, { ...MAINNET, address: OTHER });
    expect(!result.available && result.reason).toMatch(/main vault/);
    expect(reader.readMultisig).not.toHaveBeenCalled();
  });

  it("no Squads multisig at the address: unavailable", async () => {
    const { deps, reader } = setup();
    vi.mocked(reader.readMultisig).mockResolvedValueOnce(null);
    const result = await checkDraftAvailability(deps, MAINNET);
    expect(!result.available && result.reason).toMatch(/No Squads v4 multisig/);
  });
});

describe("suggestVote and the rule's earlier votes", () => {
  it("returns the open vote a member created instead of suggesting the same rule again", async () => {
    const { deps, store } = setup({ store: storeWith({ transactionIndex: 5, status: "submitted", signature: "member-sig" }) });
    const outcome = await suggestVote(deps, MAINNET, RULE, HOLDINGS);
    expect(outcome).toMatchObject({ status: "already_open", draft: { transactionIndex: 5, signature: "member-sig", proposal: { status: "Active" } } });
    expect(store.rows.filter((r) => r.status === "suggested")).toHaveLength(0);
  });

  it("suggests again once the earlier vote is closed (executed, rejected, cancelled)", async () => {
    for (const status of ["Executed", "Rejected", "Cancelled"] as const) {
      const { deps, store } = setup({ store: storeWith({ transactionIndex: 3, status: "submitted" }), proposals: { 3: { status, approvals: 2, rejections: 0 } } });
      expect((await suggestVote(deps, MAINNET, RULE, HOLDINGS)).status, status).toBe("suggested");
      expect(store.rows.filter((r) => r.status === "suggested")).toHaveLength(1);
    }
  });

  it("an approved vote not yet executed still counts as open: no second swap that could oversell", async () => {
    for (const status of ["Draft", "Active", "Approved", "Executing"] as const) {
      const { deps, store } = setup({ store: storeWith({ transactionIndex: 3, status: "submitted" }), proposals: { 3: { status, approvals: status === "Approved" || status === "Executing" ? 2 : 0, rejections: 0 } } });
      const outcome = await suggestVote(deps, MAINNET, RULE, HOLDINGS);
      expect(outcome.status, status).toBe("already_open");
      expect(outcome.status === "already_open" && "draft" in outcome && outcome.draft.proposal?.status).toBe(status);
      expect(store.rows.filter((r) => r.status === "suggested")).toHaveLength(0);
    }
  });

  it("a different rule is not blocked by another rule's open vote", async () => {
    const { deps, store } = setup({ store: storeWith({ transactionIndex: 3, status: "submitted" }) });
    expect((await suggestVote(deps, MAINNET, { ...RULE, ruleId: "b2f3c4d5-6e7f-4a8b-9c0d-1e2f3a4b5c6d" }, HOLDINGS)).status).toBe("suggested");
    expect(store.rows.filter((r) => r.status === "suggested")).toHaveLength(1);
  });

  it("makes nothing when the earlier vote's status cannot be read", async () => {
    const { deps, reader, store } = setup({ store: storeWith({ transactionIndex: 3, status: "submitted" }) });
    vi.mocked(reader.readProposal).mockRejectedValueOnce(new Error("rpc down"));
    await expect(suggestVote(deps, MAINNET, RULE, HOLDINGS)).rejects.toThrow("rpc down");
    expect(store.rows.filter((r) => r.status === "suggested")).toHaveLength(0);
  });

  it("refuses a rule that has no id", async () => {
    const { deps } = setup();
    expect((await suggestVote(deps, MAINNET, { ...RULE, ruleId: null }, HOLDINGS)).status).toBe("refused");
  });
});

describe("settlePending: an old row from before Thresh stopped creating proposals", () => {
  const THRESH = "ThReShProposer1111111111111111111111111111111";
  const legacy = (over: Partial<StoredDraft> = {}) => storeWith({ transactionIndex: 5, status: "pending", createdBy: null, signature: "old", createdAt: new Date(Date.parse("2026-12-04T14:07:00Z")), ...over });
  const withThresh = (deps: DraftDeps, creator: string | null = THRESH): DraftDeps => ({ ...deps, legacyProposer: THRESH, reader: { ...deps.reader, transactionCreator: vi.fn(async () => creator) } });

  it("stays in flight while its send may still land and nothing is on chain, and blocks a new suggestion meanwhile", async () => {
    const store = legacy();
    const { deps } = setup({ store, proposals: { 5: null } });
    expect(await suggestVote(withThresh(deps), MAINNET, RULE, HOLDINGS)).toEqual({ status: "refused", reason: IN_FLIGHT_LINE });
    expect(store.rows[0].status).toBe("pending");
  });

  it("whose proposal landed on chain (created by Thresh) is marked submitted even past the expiry, and no second vote is suggested", async () => {
    const created = Date.parse("2026-12-04T12:00:00Z");
    const store = legacy({ createdAt: new Date(created) });
    const { deps } = setup({ store });
    const late = { ...withThresh(deps), now: () => created + PENDING_EXPIRY_MS + 1 };
    expect(await settlePending(late, store.rows[0] as unknown as StoredDraft)).toBe("landed");
    expect(store.rows[0].status).toBe("submitted");
    const outcome = await suggestVote(late, MAINNET, RULE, HOLDINGS);
    expect(outcome).toMatchObject({ status: "already_open", draft: { transactionIndex: 5 } });
    expect(store.rows.filter((r) => r.status === "suggested")).toHaveLength(0);
  });

  it("is marked submitted by the next suggestion too, before the expiry", async () => {
    const store = legacy();
    const { deps } = setup({ store });
    expect((await suggestVote(withThresh(deps), MAINNET, RULE, HOLDINGS)).status).toBe("already_open");
    expect(store.rows[0].status).toBe("submitted");
  });

  it("is marked failed once its send has expired and nothing landed, and the rule is free for a suggestion", async () => {
    const created = Date.parse("2026-12-04T12:00:00Z");
    const store = legacy({ createdAt: new Date(created) });
    const { deps } = setup({ store, proposals: { 5: null } });
    expect(await settlePending({ ...withThresh(deps), now: () => created + PENDING_EXPIRY_MS + 1 }, store.rows[0] as unknown as StoredDraft)).toBe("failed");
    expect(store.rows[0].status).toBe("failed");
    expect((await suggestVote(deps, MAINNET, RULE, HOLDINGS)).status).toBe("suggested");
  });

  it("is marked failed when the index went to another creator", async () => {
    const store = legacy();
    const { deps } = setup({ store });
    expect(await settlePending(withThresh(deps, MEMBER), store.rows[0] as unknown as StoredDraft)).toBe("failed");
    expect(store.rows[0].status).toBe("failed");
  });

  it("with no Thresh address known, a proposal at its index is not guessed at: stays pending", async () => {
    const store = legacy();
    const { deps } = setup({ store });
    expect(await settlePending({ ...deps, legacyProposer: null }, store.rows[0] as unknown as StoredDraft)).toBe("in_flight");
    expect(store.rows[0].status).toBe("pending");
  });

  it("a failed chain read throws and writes nothing", async () => {
    const store = legacy();
    const { deps, reader } = setup({ store });
    vi.mocked(reader.readProposal).mockRejectedValueOnce(new Error("rpc down"));
    await expect(settlePending({ ...deps, legacyProposer: THRESH, now: () => Date.parse("2026-12-05T00:00:00Z") }, store.rows[0] as unknown as StoredDraft)).rejects.toThrow("rpc down");
    expect(store.rows[0].status).toBe("pending");
  });
});
