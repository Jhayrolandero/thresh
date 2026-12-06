import { describe, expect, it, vi } from "vitest";

import { HISTORY_PAGE_SIZE, MAX_VOTES_READ, getHistoryPage, type HistoryDeps } from "@/features/history/application/get-history";
import type { TransferPage, TransfersSource } from "@/features/history/data/helius-client";
import { NO_HISTORY, addHistoryPage, shownLegs, type HistorySoFar } from "@/features/history/domain/history-pages";
import { buildHistoryRows } from "@/features/history/domain/history-rows";
import type { TransferLeg } from "@/features/history/domain/transfer-leg";
import { transferRows } from "@/features/history/domain/transfer-rows";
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
  suggestion: null,
  createdBy: null,
  prepared: null,
  proposalPda: `pda${index}`,
  signature: `sig${index}`,
  status: "submitted",
  createdAt: new Date(timeS * 1000),
  ...over,
});

function setup(over: { member?: boolean; transfers?: TransfersSource | null; drafts?: StoredDraft[]; treasuryId?: string | null } = {}) {
  const calls = { drafts: vi.fn(), memo: vi.fn(async () => MEMO), creator: vi.fn(async () => THRESH), transfers: vi.fn() };
  const source: TransfersSource = { getTransfers: async (address, query) => (calls.transfers(address, query), { legs: [leg("a", 1000), leg("b", 900)], nextCursor: null, lastSignature: "b" }) };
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

  it("gives a next cursor only when the source has a next page, and holds back votes older than the oldest shown transaction until then", async () => {
    const source: TransfersSource = { getTransfers: async () => ({ legs: [leg("a", 1000), leg("b", 900), leg("c", 850)], nextCursor: "older", lastSignature: "c" }) };
    const { deps } = setup({ transfers: source, drafts: [draft(1, 950), draft(2, 899), draft(3, 900)] });
    const page = await ok(deps);

    expect(page.nextCursor).toBe("older");
    // "c" ends the page and may go on into the next one: held back, so the boundary is "b", the oldest shown.
    expect(page.heldSignature).toBe("c");
    expect(page.windowStartMs).toBe(900_000);
    expect(page.votes.map((v) => v.draftId)).toEqual(["d1", "d3"]);
  });

  it("gives the held-back votes on the next page, each vote once: the window is [this page's oldest transfer, the previous window start)", async () => {
    const drafts = [draft(1, 950), draft(2, 899), draft(3, 900), draft(4, 700)];
    const second: TransfersSource = { getTransfers: async () => ({ legs: [leg("c", 800), leg("d", 600)], nextCursor: null, lastSignature: "d" }) };
    const { deps } = setup({ transfers: second, drafts });
    const page = await ok(deps, { ...input, cursor: "older", beforeMs: 900_000 });

    expect(page.nextCursor).toBeNull();
    expect(page.heldSignature).toBeNull();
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

type Served = { legs: TransferLeg[]; nextCursor: string | null; lastSignature?: string | null };

/** A source that serves fixed pages by cursor ("first" for none) and records each call. lastSignature defaults to the last leg's. */
function pagedSource(pages: Record<string, Served>) {
  const asked: (string | undefined)[] = [];
  const source: TransfersSource = {
    getTransfers: async (_address, { cursor }): Promise<TransferPage> => {
      asked.push(cursor);
      const page = pages[cursor ?? "first"];
      if (!page) throw new Error(`no page ${cursor}`);
      return { legs: page.legs, nextCursor: page.nextCursor, lastSignature: page.lastSignature !== undefined ? page.lastSignature : (page.legs.at(-1)?.signature ?? null) };
    },
  };
  return { source, asked };
}

/** The client: the first page, then "Load older" until the source ends, keeping what is on screen after each page. */
async function browse(deps: HistoryDeps) {
  let soFar = addHistoryPage(NO_HISTORY, await ok(deps));
  const screens: HistorySoFar[] = [soFar];
  const sent = [...soFar.votes.map((v) => v.draftId)];
  while (soFar.nextCursor !== null) {
    const page = await ok(deps, { ...input, cursor: soFar.nextCursor, beforeMs: soFar.windowStartMs ?? undefined });
    sent.push(...page.votes.map((v) => v.draftId));
    soFar = addHistoryPage(soFar, page);
    screens.push(soFar);
  }
  return { screens, sent };
}
const rowsOf = (soFar: HistorySoFar) => buildHistoryRows({ legs: shownLegs(soFar), votes: soFar.votes, treasury: { address: VAULT, network: "mainnet" } });
const transferIds = (soFar: HistorySoFar) => rowsOf(soFar).filter((r) => r.kind === "transfer").map((r) => r.id);

const SOL = "So11111111111111111111111111111111111111111";
const USDC = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
const legOf = (signature: string, blockTime: number, over: Partial<TransferLeg> = {}): TransferLeg => ({ ...leg(signature, blockTime), ...over });
const sellSol = (signature: string, blockTime: number) => legOf(signature, blockTime, { from: VAULT, to: "pool", mint: SOL, rawAmount: "5000000", decimals: 9 });
const buyUsdc = (signature: string, blockTime: number) => legOf(signature, blockTime, { from: "pool", to: VAULT, mint: USDC, rawAmount: "295000", decimals: 6 });

describe("a transaction cut by a page boundary is held back, never shown partly", () => {
  it("holds a split swap back on the first page and shows it whole, as a Swap, after Load older", async () => {
    const { source, asked } = pagedSource({
      first: { legs: [legOf("a", 1000), buyUsdc("swap", 900)], nextCursor: "c1" },
      c1: { legs: [sellSol("swap", 900), legOf("b", 800)], nextCursor: null },
    });
    const { screens } = await browse(setup({ transfers: source }).deps);

    expect(screens[0].heldSignature).toBe("swap");
    expect(transferIds(screens[0])).toEqual(["tx:a"]);
    expect(rowsOf(screens[1]).find((r) => r.id === "tx:swap")).toMatchObject({ title: "Swap", amount: "-0.005 SOL → +0.295 USDC" });
    expect(transferIds(screens[1])).toEqual(["tx:a", "tx:swap", "tx:b"]);
    expect(asked).toEqual([undefined, "c1"]);
  });

  it("keeps holding it through a page whose rows are all left out of legs but still belong to it (raw signature, not legs)", async () => {
    const { source, asked } = pagedSource({
      first: { legs: [legOf("a", 1000), buyUsdc("swap", 900)], nextCursor: "c1" },
      // Only a changeOwner row of the swap: no legs, but the page's last row is still the swap.
      c1: { legs: [], nextCursor: "c2", lastSignature: "swap" },
      c2: { legs: [sellSol("swap", 900), legOf("b", 800)], nextCursor: null },
    });
    const { screens } = await browse(setup({ transfers: source }).deps);

    expect(screens[1].heldSignature).toBe("swap");
    expect(transferIds(screens[1])).toEqual(["tx:a"]);
    expect(rowsOf(screens[2]).find((r) => r.id === "tx:swap")).toMatchObject({ title: "Swap", amount: "-0.005 SOL → +0.295 USDC" });
    expect(asked).toEqual([undefined, "c1", "c2"]);
  });

  it("keeps holding it through a page with no rows at all (it may still go on)", async () => {
    const { source } = pagedSource({
      first: { legs: [legOf("a", 1000), buyUsdc("swap", 900)], nextCursor: "c1" },
      c1: { legs: [], nextCursor: "c2", lastSignature: null },
      c2: { legs: [sellSol("swap", 900)], nextCursor: null },
    });
    const { screens } = await browse(setup({ transfers: source }).deps);

    expect(screens[1].heldSignature).toBe("swap");
    expect(transferIds(screens[1])).toEqual(["tx:a"]);
    expect(rowsOf(screens[2]).find((r) => r.id === "tx:swap")).toMatchObject({ title: "Swap" });
  });

  it("shows every swap whole over several pages in a row that each end mid-swap, with one Helius call per page", async () => {
    const { source, asked } = pagedSource({
      first: { legs: [legOf("a", 1000), sellSol("s1", 900)], nextCursor: "c1" },
      c1: { legs: [buyUsdc("s1", 900), sellSol("s2", 800)], nextCursor: "c2" },
      c2: { legs: [buyUsdc("s2", 800), sellSol("s3", 700)], nextCursor: "c3" },
      c3: { legs: [buyUsdc("s3", 700), legOf("z", 600)], nextCursor: null },
    });
    const { screens } = await browse(setup({ transfers: source }).deps);

    expect(screens.map(transferIds)).toEqual([["tx:a"], ["tx:a", "tx:s1"], ["tx:a", "tx:s1", "tx:s2"], ["tx:a", "tx:s1", "tx:s2", "tx:s3", "tx:z"]]);
    for (const screen of screens) {
      for (const row of rowsOf(screen).filter((r) => r.id.startsWith("tx:s"))) expect(row).toMatchObject({ title: "Swap", amount: "-0.005 SOL → +0.295 USDC" });
    }
    expect(asked).toEqual([undefined, "c1", "c2", "c3"]);
  });

  it("holds one transaction whose legs fill whole pages until a page ends on another signature, then shows it whole", async () => {
    const big = (n: number) => Array.from({ length: n }, () => legOf("big", 900));
    const { source, asked } = pagedSource({
      first: { legs: [legOf("a", 1000), ...big(1)], nextCursor: "c1" },
      c1: { legs: big(3), nextCursor: "c2" },
      c2: { legs: big(3), nextCursor: "c3" },
      c3: { legs: [...big(1), legOf("d", 700)], nextCursor: "c4" },
      c4: { legs: [legOf("e", 600)], nextCursor: null },
    });
    const { screens } = await browse(setup({ transfers: source }).deps);
    const whole = transferRows(big(8), { address: VAULT, network: "mainnet" })[0];

    expect(screens.map((s) => s.heldSignature)).toEqual(["big", "big", "big", "d", null]);
    expect(screens.slice(0, 3).map(transferIds)).toEqual([["tx:a"], ["tx:a"], ["tx:a"]]);
    expect(transferIds(screens[3])).toEqual(["tx:a", "tx:big"]);
    expect(rowsOf(screens[3]).find((r) => r.id === "tx:big")).toEqual(whole);
    expect(transferIds(screens[4])).toEqual(["tx:a", "tx:big", "tx:d", "tx:e"]);
    expect(asked).toEqual([undefined, "c1", "c2", "c3", "c4"]);
  });

  it("shows a held transaction whole when the source ends while it is still running", async () => {
    const { source } = pagedSource({
      first: { legs: [legOf("a", 1000), legOf("big", 900)], nextCursor: "c1" },
      c1: { legs: [legOf("big", 900), legOf("big", 900)], nextCursor: null },
    });
    const { screens } = await browse(setup({ transfers: source }).deps);

    expect(screens[1].heldSignature).toBeNull();
    expect(rowsOf(screens[1]).find((r) => r.id === "tx:big")).toEqual(transferRows([legOf("big", 900), legOf("big", 900), legOf("big", 900)], { address: VAULT, network: "mainnet" })[0]);
  });
});

describe("votes across Load older", () => {
  it("sends each vote exactly once over many pages, empty and held-only pages included, and never above a missing transfer", async () => {
    const drafts = [draft(1, 1100), draft(2, 950), draft(3, 900), draft(4, 870), draft(5, 820), draft(6, 760), draft(7, 650), draft(8, 50)];
    const { source, asked } = pagedSource({
      first: { legs: [legOf("a", 1000), legOf("b", 880)], nextCursor: "c1" }, // shows a, holds b
      c1: { legs: [], nextCursor: "c2", lastSignature: null }, // no rows
      c2: { legs: [legOf("b", 880)], nextCursor: "c3" }, // only the held one: shows nothing
      c3: { legs: [legOf("b", 880), legOf("c", 800), legOf("d", 750)], nextCursor: "c4" }, // shows b, c; holds d
      c4: { legs: [], nextCursor: "c5", lastSignature: "d" }, // filtered rows of d
      c5: { legs: [legOf("e", 700)], nextCursor: null },
    });
    const { screens, sent } = await browse(setup({ transfers: source, drafts }).deps);

    expect(sent.toSorted()).toEqual(drafts.map((d) => d.id).toSorted());
    expect(new Set(sent).size).toBe(sent.length);
    for (const screen of screens.filter((s) => s.nextCursor !== null)) {
      // While older transfers remain, no vote is older than the oldest transfer row on screen.
      const transfers = rowsOf(screen).filter((r) => r.kind === "transfer");
      const oldestShown = Math.min(...transfers.map((r) => r.timeMs));
      for (const vote of screen.votes) expect(vote.createdAtMs).toBeGreaterThanOrEqual(oldestShown);
    }
    expect(screens.map((s) => s.votes.length)).toEqual([1, 1, 1, 5, 5, 8]);
    expect(asked).toEqual([undefined, "c1", "c2", "c3", "c4", "c5"]);
  });

  it("carries the boundary through a page that shows nothing and sends no votes with it", async () => {
    const { source } = pagedSource({ c1: { legs: [legOf("x", 850)], nextCursor: "c2" } });
    const { deps } = setup({ transfers: source, drafts: [draft(1, 800), draft(2, 500)] });
    expect(await ok(deps, { ...input, cursor: "c1", beforeMs: 900_000 })).toMatchObject({ heldSignature: "x", nextCursor: "c2", windowStartMs: 900_000, votes: [] });
  });

  it("carries 'no boundary yet' through a first page that shows nothing, so nothing is sent early", async () => {
    const { source } = pagedSource({ first: { legs: [legOf("x", 850)], nextCursor: "c1" } });
    const { deps } = setup({ transfers: source, drafts: [draft(1, 800)] });
    expect(await ok(deps)).toMatchObject({ nextCursor: "c1", windowStartMs: null, votes: [] });
  });
});
