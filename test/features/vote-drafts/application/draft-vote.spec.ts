import { describe, expect, it, vi } from "vitest";

import { checkDraftAvailability, draftVote, type DraftDeps, type DraftTreasury } from "@/features/vote-drafts/application/draft-vote";
import { memoryDraftStore, type DraftStore } from "@/features/vote-drafts/data/squad-draft-repository";
import type { DraftPlan, SquadsReader } from "@/features/vote-drafts/data/squads-chain";
import type { DecodedMultisigState } from "@/features/treasury/data/solana/squads";
import type { BrokenRuleInput } from "@/features/vote-drafts/domain/broken-rule";
import { CANNOT_PROPOSE_LINE, MAINNET_READ_ONLY_LINE } from "@/features/vote-drafts/domain/proposer-permission";
import type { ProposalState } from "@/features/vote-drafts/domain/vote-draft";

const DEMO = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const PROPOSER = "4Bdm9XBxe9RJqEUdskBuhvEuH9nmHd4oZedh3oKYwucg";
const DESTINATION = "AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx";
const DEMO_VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const TREASURY: DraftTreasury = { id: "0b8f8d9e-5a37-4a0f-9a4f-8f8f9b3c1a11", network: "devnet", address: DEMO_VAULT, multisig: DEMO };
const RULE_ID = "a2f3c4d5-6e7f-4a8b-9c0d-1e2f3a4b5c6d";
const RULE: BrokenRuleInput = { ruleId: RULE_ID, ruleText: "Keep SOL under 40%", now: "SOL 60%", shareCap: { coin: "SOL", sharePct: 60, limitPct: 40 } };
const SOL = 1_000_000_000;

const state = (permissions: number, transactionIndex = 4): DecodedMultisigState => ({
  threshold: 2,
  transactionIndex,
  staleTransactionIndex: 0,
  members: [
    { key: PROPOSER, permissions },
    { key: "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q", permissions: 7 },
  ],
});

function setup(options: { permissions?: number; vault?: number; proposals?: Record<number, ProposalState | null>; store?: DraftStore } = {}) {
  const proposals = { ...options.proposals };
  const reader: SquadsReader = {
    readMultisig: vi.fn(async () => state(options.permissions ?? 1)),
    vaultLamports: vi.fn(async () => options.vault ?? 10 * SOL),
    readProposal: vi.fn(async (_m: string, index: number) => (index in proposals ? proposals[index] : { status: "Active" as const, approvals: 0, rejections: 0 })),
  };
  const sent: DraftPlan[] = [];
  const sender = {
    proposer: PROPOSER,
    send: vi.fn(async (plan: DraftPlan) => {
      sent.push(plan);
      return { signature: `sig-${plan.transactionIndex}` };
    }),
  };
  const store = options.store ?? memoryDraftStore();
  const deps: DraftDeps = { reader, sender, store, destination: DESTINATION };
  return { deps, reader, sender, sent, store };
}

describe("checkDraftAvailability", () => {
  it("mainnet is read-only, with no chain read", async () => {
    const { deps, reader } = setup();
    expect(await checkDraftAvailability(deps, { ...TREASURY, network: "mainnet" })).toEqual({ available: false, reason: MAINNET_READ_ONLY_LINE });
    expect(reader.readMultisig).not.toHaveBeenCalled();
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
    expect(await checkDraftAvailability(deps, TREASURY)).toEqual({ available: true, threshold: 2, transactionIndex: 4 });
  });
});

describe("draftVote", () => {
  it("drafts at the next transaction index, sized from the share cap, with the reason as memo", async () => {
    const { deps, sent, store } = setup();
    const outcome = await draftVote(deps, TREASURY, RULE);

    expect(outcome.status).toBe("drafted");
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ multisig: DEMO, transactionIndex: 5, vaultIndex: 0, destination: DESTINATION, memo: "Thresh draft: Keep SOL under 40% broke: SOL 60%" });
    expect(sent[0].lamports).toBe(Math.ceil((10 * SOL * 0.2) / (0.6 * 0.6)));
    if (outcome.status !== "drafted") return;
    expect(outcome.draft).toMatchObject({
      ruleId: RULE_ID,
      transactionIndex: 5,
      signature: "sig-5",
      explorerUrl: "https://explorer.solana.com/tx/sig-5?cluster=devnet",
      squadsUrl: null,
      threshold: 2,
      proposal: { status: "Active", approvals: 0, rejections: 0 },
      transfer: { basis: "share_cap", destination: DESTINATION },
    });
    expect(await store.latestForRule(TREASURY.id, RULE_ID)).toMatchObject({ transactionIndex: 5, signature: "sig-5", proposalPda: outcome.draft.proposalPda });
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

  it("refuses on mainnet and sends nothing", async () => {
    const { deps, sender } = setup();
    expect(await draftVote(deps, { ...TREASURY, network: "mainnet" }, RULE)).toEqual({ status: "refused", reason: MAINNET_READ_ONLY_LINE });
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
    if (first.status !== "drafted" || second.status !== "already_open") return;
    expect(second.draft).toMatchObject({ transactionIndex: 5, signature: "sig-5", proposalPda: first.draft.proposalPda, proposal: { status: "Active" } });
  });

  it("drafts again once the earlier vote is closed (executed, rejected, cancelled)", async () => {
    for (const status of ["Executed", "Rejected", "Cancelled", "Approved"] as const) {
      const store = memoryDraftStore();
      await store.add({ ruleId: RULE_ID, treasuryId: TREASURY.id, multisig: DEMO, transactionIndex: 3, proposalPda: "p", signature: "old" });
      const { deps, sender } = setup({ store, proposals: { 3: { status, approvals: 2, rejections: 0 } } });
      expect((await draftVote(deps, TREASURY, RULE)).status).toBe("drafted");
      expect(sender.send).toHaveBeenCalledTimes(1);
    }
  });

  it("a different rule is not blocked by another rule's open draft", async () => {
    const { deps, sender } = setup();
    await draftVote(deps, TREASURY, RULE);
    await draftVote(deps, TREASURY, { ...RULE, ruleId: "b2f3c4d5-6e7f-4a8b-9c0d-1e2f3a4b5c6d" });
    expect(sender.send).toHaveBeenCalledTimes(2);
  });

  it("does not draft when the earlier draft's status cannot be read", async () => {
    const store = memoryDraftStore();
    await store.add({ ruleId: RULE_ID, treasuryId: TREASURY.id, multisig: DEMO, transactionIndex: 3, proposalPda: "p", signature: "old" });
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

  it("still returns a draft that landed when storing it fails, and reports it", async () => {
    const store: DraftStore = { latestForRule: async () => null, add: async () => Promise.reject(new Error("db down")) };
    const { deps } = setup({ store });
    const onStoreFailure = vi.fn();
    const outcome = await draftVote({ ...deps, onStoreFailure }, TREASURY, RULE);
    expect(outcome.status).toBe("drafted");
    expect(onStoreFailure).toHaveBeenCalledOnce();
  });

  it("a failed read-back leaves the proposal unknown, not the draft failed", async () => {
    const { deps, reader } = setup();
    vi.mocked(reader.readProposal).mockRejectedValueOnce(new Error("rpc down"));
    const outcome = await draftVote(deps, TREASURY, { ...RULE, ruleId: null });
    expect(outcome.status === "drafted" && outcome.draft.proposal).toBeNull();
  });
});
