import { describe, expect, it, vi } from "vitest";

import { HISTORY_PAGE_SIZE, MAX_BOUNDARY_PAGES, MAX_VOTES_READ, getHistoryPage, type HistoryDeps } from "@/features/history/application/get-history";
import type { TransfersSource } from "@/features/history/data/helius-client";
import { mergeVotes } from "@/features/history/domain/merge-votes";
import { buildHistoryRows } from "@/features/history/domain/history-rows";
import type { TransferLeg } from "@/features/history/domain/transfer-leg";
import type { StoredDraft } from "@/features/vote-drafts/data/squad-draft-repository";

const VAULT = "3AKLyQqJy2vtwPD1gbCXB7bCGxhyYf6k7nCRKPwS3idi";
const MULTISIG = "DYypFPdvCXzBYPLqGpbeZ6Fhn6yHCmvkq3GDXJ4cmeL8";
const THRESH = "W6G1dJmVSbNvPWF3A1CAPG7bWS1Cc2n4VHH8bWb2S4h3";
const MEMO = "Thresh draft: Keep SOL under 40% broke: 55%. Sells 0.01 SOL for ~0.5 USDC (Jupiter quote 08:10).";

const leg = (signature: string, blockTime: number): TransferLeg => ({ signature, blockTime, from: "EtY4", to: VAULT, mint: "So11111111111111111111111111111111111111111", rawAmount: "1", decimals: 9 });
const draft = (index: number, timeS: number, over: Partial<StoredDraft> = {}): StoredDraft => ({
  id: `d${index}`,
  ruleId: "r1",
  treasuryId: "t1",
  multisig: MULTISIG,
  transactionIndex: index,
  proposalPda: `pda${index}`,
  signature: `sig${index}`,
  status: "submitted",
  createdAt: new Date(timeS * 1000),
  ...over,
});

function setup(over: { member?: boolean; transfers?: TransfersSource | null; drafts?: StoredDraft[]; treasuryId?: string | null } = {}) {
  const calls = { drafts: vi.fn(), memo: vi.fn(async () => MEMO), creator: vi.fn(async () => THRESH), transfers: vi.fn() };
  const source: TransfersSource = { getTransfers: async (address, query) => (calls.transfers(address, query), { legs: [leg("a", 1000), leg("b", 900)], nextCursor: null }) };
  const deps: HistoryDeps = {
    isMember: async () => over.member ?? true,
    treasuryId: async () => (over.treasuryId === undefined ? "t1" : over.treasuryId),
    drafts: async (id) => (calls.drafts(id), over.drafts ?? []),
    rules: async () => [{ id: "r1", text: "Keep SOL under 40%" }],
    reader: { vaultMemo: calls.memo, transactionCreator: calls.creator },
    transfers: over.transfers === undefined ? source : over.transfers,
  };
  return { deps, calls };
}

const input = { address: VAULT, network: "mainnet" as const };
const ok = async (deps: HistoryDeps, i: Parameters<typeof getHistoryPage>[1] = input) => {
  const result = await getHistoryPage(deps, i);
  if (result.status !== "ok") throw new Error("expected ok");
  return result.page;
};

describe("members-only gate", () => {
  it("gives anyone but a member nothing and reads nothing: no Helius call, no draft read, no chain read", async () => {
    const { deps, calls } = setup({ member: false, drafts: [draft(1, 950)] });
    expect(await getHistoryPage(deps, input)).toEqual({ status: "members_only" });
    expect(await getHistoryPage(deps, { ...input, cursor: "next-page" })).toEqual({ status: "members_only" });
    expect(calls.transfers).not.toHaveBeenCalled();
    expect(calls.drafts).not.toHaveBeenCalled();
    expect(calls.memo).not.toHaveBeenCalled();
  });

  it("asks the membership check about this address and network", async () => {
    const isMember = vi.fn(async () => true);
    const { deps } = setup();
    await getHistoryPage({ ...deps, isMember }, { address: VAULT, network: "devnet" });
    expect(isMember).toHaveBeenCalledWith(VAULT, "devnet");
  });
});

describe("getHistoryPage", () => {
  it("reads the first HISTORY_PAGE_SIZE transfers of the treasury's address and the landed votes with their memo, creator and rule", async () => {
    const { deps, calls } = setup({ drafts: [draft(1, 950), draft(2, 940, { status: "failed" }), draft(3, 930, { status: "pending" })] });
    const page = await ok(deps);

    expect(calls.transfers).toHaveBeenCalledWith(VAULT, { limit: HISTORY_PAGE_SIZE, cursor: undefined });
    expect(HISTORY_PAGE_SIZE).toBe(25);
    expect(page.transfers).toBe("ok");
    expect(page.legs.map((l) => l.signature)).toEqual(["a", "b"]);
    expect(page.votes).toEqual([{ draftId: "d1", transactionIndex: 1, signature: "sig1", proposalPda: "pda1", rule: "Keep SOL under 40%", memo: MEMO, creator: THRESH, createdAtMs: 950_000 }]);
    expect(calls.drafts).toHaveBeenCalledWith("t1");
  });

  it("gives a next cursor only when the source has a next page, and holds back votes older than the oldest transfer until then", async () => {
    const source: TransfersSource = { getTransfers: async () => ({ legs: [leg("a", 1000), leg("b", 900)], nextCursor: "older" }) };
    const { deps } = setup({ transfers: source, drafts: [draft(1, 950), draft(2, 899), draft(3, 900)] });
    const page = await ok(deps);

    expect(page.nextCursor).toBe("older");
    expect(page.windowStartMs).toBe(900_000);
    expect(page.votes.map((v) => v.draftId)).toEqual(["d1", "d3"]);
  });

  it("gives the held-back votes on the next page, each vote once: the window is [this page's oldest transfer, the previous window start)", async () => {
    const drafts = [draft(1, 950), draft(2, 899), draft(3, 900), draft(4, 700)];
    const second: TransfersSource = { getTransfers: async () => ({ legs: [leg("c", 800), leg("d", 600)], nextCursor: null }) };
    const { deps } = setup({ transfers: second, drafts });
    const page = await ok(deps, { ...input, cursor: "older", beforeMs: 900_000 });

    expect(page.nextCursor).toBeNull();
    expect(page.windowStartMs).toBeNull();
    expect(page.votes.map((v) => v.draftId)).toEqual(["d2", "d4"]);
  });

  it("shows no Load older when the source has no next page", async () => {
    expect((await ok(setup().deps)).nextCursor).toBeNull();
  });

  it("still returns every vote, flagged failed, when Helius fails", async () => {
    const down: TransfersSource = { getTransfers: async () => Promise.reject(new Error("boom")) };
    const { deps } = setup({ transfers: down, drafts: [draft(1, 950), draft(2, 100)] });
    const page = await ok(deps);

    expect(page).toMatchObject({ transfers: "failed", legs: [], nextCursor: null, windowStartMs: null });
    expect(page.votes.map((v) => v.draftId)).toEqual(["d1", "d2"]);
  });

  it("returns votes only, flagged unavailable, with no transfer source (devnet)", async () => {
    const { deps } = setup({ transfers: null, drafts: [draft(1, 950)] });
    const page = await ok(deps, { address: VAULT, network: "devnet" });
    expect(page).toMatchObject({ transfers: "unavailable", legs: [], nextCursor: null });
    expect(page.votes).toHaveLength(1);
  });

  it("keeps a vote whose memo or creator can't be read, as null, and a vote whose rule was deleted", async () => {
    const { deps, calls } = setup({ drafts: [draft(1, 950, { ruleId: null })] });
    calls.memo.mockRejectedValue(new Error("rpc"));
    calls.creator.mockRejectedValue(new Error("rpc"));
    const [vote] = (await ok(deps)).votes;
    expect(vote).toMatchObject({ rule: null, memo: null, creator: null, transactionIndex: 1 });
  });

  it("reads chain details for the newest MAX_VOTES_READ votes only, and still lists the rest", async () => {
    const drafts = Array.from({ length: MAX_VOTES_READ + 3 }, (_, i) => draft(i + 1, 5000 - i));
    const { deps, calls } = setup({ drafts });
    const page = await ok(deps);

    expect(page.votes).toHaveLength(MAX_VOTES_READ + 3);
    expect(calls.memo).toHaveBeenCalledTimes(MAX_VOTES_READ);
    expect(page.votes[MAX_VOTES_READ]).toMatchObject({ memo: null, creator: null });
  });

  it("has no votes for a treasury that isn't watched", async () => {
    const { deps, calls } = setup({ treasuryId: null, drafts: [draft(1, 950)] });
    expect((await ok(deps)).votes).toEqual([]);
    expect(calls.drafts).not.toHaveBeenCalled();
  });
});

/** A source that serves fixed pages by cursor (undefined is the first page) and records each call. */
function pagedSource(pages: Record<string, { legs: TransferLeg[]; nextCursor: string | null }>) {
  const asked: (string | undefined)[] = [];
  const source: TransfersSource = {
    getTransfers: async (_address, { cursor }) => {
      asked.push(cursor);
      return pages[cursor ?? "first"];
    },
  };
  return { source, asked };
}
const SOL = "So11111111111111111111111111111111111111111";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const legOf = (signature: string, blockTime: number, over: Partial<TransferLeg> = {}): TransferLeg => ({ ...leg(signature, blockTime), ...over });

describe("a transaction split across a page boundary", () => {
  const sell = legOf("swap", 900, { from: VAULT, to: "pool", mint: SOL, rawAmount: "5000000", decimals: 9 });
  const buy = legOf("swap", 900, { from: "pool", to: VAULT, mint: USDC, rawAmount: "295000", decimals: 6 });

  it("is finished from the next page before anything is shown: the swap's two legs, not a lone Deposit", async () => {
    const { source, asked } = pagedSource({
      first: { legs: [legOf("a", 1000), buy], nextCursor: "c1" },
      c1: { legs: [sell, legOf("b", 800)], nextCursor: "c2" },
      c2: { legs: [legOf("b", 800), legOf("z", 100)], nextCursor: null },
    });
    const page = await ok(setup({ transfers: source }).deps);
    const rows = buildHistoryRows({ legs: page.legs, votes: [], treasury: { address: VAULT, network: "mainnet" } });

    expect(page.legs.filter((l) => l.signature === "swap")).toHaveLength(2);
    expect(rows.find((r) => r.id === "tx:swap")).toMatchObject({ title: "Swap", amount: "-0.005 SOL → +0.295 USDC" });
    // "b" ends the page it was found on and continues in c2: it is finished too, and the page ends once nothing straddles.
    expect(page.legs.map((l) => l.signature)).toEqual(["a", "swap", "swap", "b", "b", "z"]);
    expect(page.nextCursor).toBeNull();
    expect(asked).toEqual([undefined, "c1", "c2"]);
  });

  it("leaves the page and its cursor alone when the next page starts a new transaction (the look-ahead is dropped)", async () => {
    const { source, asked } = pagedSource({
      first: { legs: [legOf("a", 1000), legOf("b", 900)], nextCursor: "c1" },
      c1: { legs: [legOf("c", 800)], nextCursor: "c2" },
    });
    const page = await ok(setup({ transfers: source }).deps);

    expect(page.legs.map((l) => l.signature)).toEqual(["a", "b"]);
    expect(page.nextCursor).toBe("c1");
    expect(asked).toEqual([undefined, "c1"]);
  });

  it("keeps paging while the transaction runs on, and puts the votes' boundary at the oldest leg read", async () => {
    const { source } = pagedSource({
      first: { legs: [legOf("a", 1000), legOf("big", 900)], nextCursor: "c1" },
      c1: { legs: [legOf("big", 900), legOf("big", 900)], nextCursor: "c2" },
      c2: { legs: [legOf("big", 900), legOf("d", 700)], nextCursor: "c3" },
      c3: { legs: [legOf("e", 600)], nextCursor: null },
    });
    const { deps } = setup({ transfers: source, drafts: [draft(1, 950), draft(2, 800), draft(3, 650)] });
    const page = await ok(deps);

    expect(page.legs.filter((l) => l.signature === "big")).toHaveLength(4);
    expect(page.nextCursor).toBe("c3");
    expect(page.windowStartMs).toBe(700_000);
    expect(page.votes.map((v) => v.draftId)).toEqual(["d1", "d2"]);
  });

  it("shows no transfers, flagged failed, rather than a row with legs missing, when one transaction outruns MAX_BOUNDARY_PAGES", async () => {
    const pages: Record<string, { legs: TransferLeg[]; nextCursor: string | null }> = { first: { legs: [legOf("huge", 900)], nextCursor: "c0" } };
    for (let i = 0; i <= MAX_BOUNDARY_PAGES + 1; i++) pages[`c${i}`] = { legs: [legOf("huge", 900)], nextCursor: `c${i + 1}` };
    const { deps } = setup({ transfers: pagedSource(pages).source, drafts: [draft(1, 950)] });
    const page = await ok(deps);

    expect(page).toMatchObject({ transfers: "failed", legs: [], nextCursor: null });
    expect(page.votes).toHaveLength(1);
  });
});

describe("the vote boundary across Load older", () => {
  it("carries the boundary through a page with no shown transfers and sends no votes with it", async () => {
    const empty = pagedSource({ c1: { legs: [], nextCursor: "c2" } });
    const { deps } = setup({ transfers: empty.source, drafts: [draft(1, 800), draft(2, 500), draft(3, 100)] });
    const page = await ok(deps, { ...input, cursor: "c1", beforeMs: 900_000 });

    expect(page).toMatchObject({ legs: [], transfers: "ok", nextCursor: "c2", windowStartMs: 900_000, votes: [] });
  });

  it("carries 'no boundary yet' through an empty first page, so nothing is sent early and nothing is sent twice", async () => {
    const empty = pagedSource({ first: { legs: [], nextCursor: "c1" } });
    const { deps } = setup({ transfers: empty.source, drafts: [draft(1, 800)] });
    expect(await ok(deps)).toMatchObject({ nextCursor: "c1", windowStartMs: null, votes: [] });
  });

  it("lists every vote once over a first page, an empty page and a last page, with the client's own merge as the second guard", async () => {
    const drafts = [draft(1, 950), draft(2, 850), draft(3, 750), draft(4, 150)];
    const { source } = pagedSource({
      first: { legs: [legOf("a", 1000), legOf("b", 800)], nextCursor: "c1" },
      c1: { legs: [], nextCursor: "c2" },
      c2: { legs: [legOf("c", 700), legOf("d", 100)], nextCursor: null },
    });
    const { deps } = setup({ transfers: source, drafts });

    const first = await ok(deps);
    const second = await ok(deps, { ...input, cursor: first.nextCursor ?? undefined, beforeMs: first.windowStartMs ?? undefined });
    const third = await ok(deps, { ...input, cursor: second.nextCursor ?? undefined, beforeMs: second.windowStartMs ?? undefined });

    const sent = [...first.votes, ...second.votes, ...third.votes].map((v) => v.draftId);
    expect(sent.sort()).toEqual(["d1", "d2", "d3", "d4"]);
    expect(mergeVotes(mergeVotes(first.votes, second.votes), third.votes)).toHaveLength(4);
  });
});
