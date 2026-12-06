import { describe, expect, it, vi } from "vitest";

import { MAX_VOTES_CHECKED, MAX_VOTES_LISTED, readVoteStatus, type VoteStatusDeps } from "@/features/vote-drafts/application/vote-status";
import type { StoredDraft } from "@/features/vote-drafts/data/squad-draft-repository";
import { PROPOSAL_STATUSES } from "@/features/vote-drafts/domain/vote-draft";
import { voteStateOf } from "@/features/vote-drafts/domain/vote-status";

const TREASURY = { id: "t1", network: "mainnet" as const, address: "VaultAddr1111111111111111111111111111111111" };
const MULTISIG = "Multisig111111111111111111111111111111111111";

const draft = (index: number, over: Partial<StoredDraft> = {}): StoredDraft => ({
  id: `d${index}`,
  ruleId: "r1",
  treasuryId: "t1",
  multisig: MULTISIG,
  transactionIndex: index,
  proposalPda: `pda${index}`,
  signature: `sig${index}`,
  status: "submitted",
  createdAt: new Date(1_700_000_000_000 + index),
  suggestion: null,
  createdBy: null,
  prepared: null,
  ...over,
});

function deps(drafts: StoredDraft[], over: Partial<VoteStatusDeps["reader"]> = {}) {
  const reader = {
    readMultisig: vi.fn(async () => ({ threshold: 2, transactionIndex: 9, staleTransactionIndex: 0, rentCollector: null, members: [] })),
    readProposal: vi.fn(async () => ({ status: "Active" as const, approvals: 1, rejections: 0 })),
    ...over,
  };
  const value: VoteStatusDeps = { reader, drafts: async () => drafts, rules: async () => [{ id: "r1", text: "Keep SOL under 40%" }] };
  return { value, reader };
}

describe("voteStateOf", () => {
  it("maps Squads' seven statuses to the five a member asks about, and unread to unknown", () => {
    expect(Object.fromEntries(PROPOSAL_STATUSES.map((s) => [s, voteStateOf(s)]))).toEqual({
      Draft: "open",
      Active: "open",
      Approved: "approved",
      Executing: "approved",
      Executed: "executed",
      Rejected: "rejected",
      Cancelled: "cancelled",
    });
    expect(voteStateOf(null)).toBe("unknown");
  });
});

describe("readVoteStatus", () => {
  it("returns rule, state, approvals against the threshold and links, from a read-only chain read", async () => {
    const { value } = deps([draft(5)]);
    expect((await readVoteStatus(value, TREASURY)).votes).toEqual([
      {
        rule: "Keep SOL under 40%",
        network: "mainnet",
        status: "open",
        approvals: 1,
        threshold: 2,
        squadsLink: `https://app.squads.so/squads/${TREASURY.address}/transactions`,
        explorerLink: "https://explorer.solana.com/tx/sig5",
        draftedAt: 1_700_000_000_005,
      },
    ]);
  });

  it("leaves a vote's state unknown (with its stored facts) when the proposal can't be read, never a guess", async () => {
    const { value } = deps([draft(5)], { readProposal: vi.fn(async () => { throw new Error("rpc down"); }), readMultisig: vi.fn(async () => null) });
    expect((await readVoteStatus(value, TREASURY)).votes).toEqual([expect.objectContaining({ status: "unknown", approvals: null, threshold: null, explorerLink: "https://explorer.solana.com/tx/sig5" })]);
  });

  it("lists only drafts that landed, newest first, at most ten finished ones, reading the multisig once", async () => {
    const many = Array.from({ length: 14 }, (_, i) => draft(14 - i));
    const { value, reader } = deps([draft(99, { status: "failed" }), draft(98, { status: "pending" }), ...many], { readProposal: vi.fn(async () => ({ status: "Executed" as const, approvals: 2, rejections: 0 })) });
    const result = await readVoteStatus(value, TREASURY);
    expect(result.votes).toHaveLength(MAX_VOTES_LISTED);
    expect(result.votes[0].draftedAt).toBe(1_700_000_000_014);
    expect(result).toMatchObject({ notChecked: 0, settledNotListed: 4 });
    expect(reader.readMultisig).toHaveBeenCalledTimes(1);
    expect(reader.readProposal).toHaveBeenCalledTimes(14);
  });

  it("finds an old open vote hidden behind more than ten newer finished ones", async () => {
    const drafts = Array.from({ length: 15 }, (_, i) => draft(15 - i));
    const readProposal = vi.fn(async (_m: string, index: number) => (index === 2 ? { status: "Active" as const, approvals: 1, rejections: 0 } : { status: "Executed" as const, approvals: 2, rejections: 0 }));
    const { value } = deps(drafts, { readProposal });
    const result = await readVoteStatus(value, TREASURY);
    expect(result.votes.filter((v) => v.status === "open")).toEqual([expect.objectContaining({ draftedAt: 1_700_000_000_002 })]);
    expect(result.votes).toHaveLength(MAX_VOTES_LISTED);
    expect(result.notChecked).toBe(0);
  });

  it("lists every unfinished vote even past ten, and says how many older drafts it did not read", async () => {
    const drafts = Array.from({ length: MAX_VOTES_CHECKED + 5 }, (_, i) => draft(MAX_VOTES_CHECKED + 5 - i));
    const { value, reader } = deps(drafts);
    const result = await readVoteStatus(value, TREASURY);
    expect(reader.readProposal).toHaveBeenCalledTimes(MAX_VOTES_CHECKED);
    expect(result.votes).toHaveLength(MAX_VOTES_CHECKED);
    expect(result).toMatchObject({ notChecked: 5, settledNotListed: 0 });
  });

  it("names a deleted rule as no rule, and gives an Explorer link only on devnet (the Squads app has no view)", async () => {
    const { value } = deps([draft(1, { ruleId: null })]);
    const [row] = (await readVoteStatus(value, { ...TREASURY, network: "devnet" })).votes;
    expect(row).toMatchObject({ rule: null, network: "devnet", squadsLink: null, explorerLink: "https://explorer.solana.com/tx/sig1?cluster=devnet" });
  });
});
