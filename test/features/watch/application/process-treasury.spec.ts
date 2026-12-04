import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PaymentOut } from "@/features/treasury/domain/payments";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";
import { memoryAlertStore } from "@/features/watch/data/alert-repository";
import { memoryWatchStateStore } from "@/features/watch/data/watch-state-repository";
import { createExplainer } from "@/features/watch/application/explain-alert";
import { createTreasuryProcessor, type ProcessDeps, type TreasuryWorld } from "@/features/watch/application/process-treasury";

const NOW = Date.parse("2026-12-04T10:00:00Z");
const treasury: WatchedTreasury = { id: "t1", address: "VAULT", network: "devnet", kind: "squads_vault", multisigAddress: "MS", label: null, createdAt: new Date(0) };
const live = { assertLive: () => undefined };

const pay = (id: string, at: string): PaymentOut => ({ transferId: id, txHash: `tx-${id}`, at, amount: 4000, symbol: "USDC", tokenAddress: "mintA", toAddress: "7Gk2AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA9vQp", valueUsd: 4000, firstToAddress: true });
const world = (over: Partial<TreasuryWorld> = {}): TreasuryWorld => ({ rules: [], payments: null, coins: null, notes: [], ...over });
const rule = (status: "ok" | "broken" | "unknown", id = "r1") => ({ id, text: "No coin above 40%", status, now: "SOL 55%", detail: "SOL's share of the treasury is 55%, past the 40% limit." });

type Harness = ReturnType<typeof harness>;
function harness(current: { world: TreasuryWorld; chat?: number | null } = { world: world() }) {
  const state = memoryWatchStateStore();
  let clock = NOW;
  const alerts = memoryAlertStore(() => clock);
  const posts: { chatId: number; text: string }[] = [];
  const post = vi.fn(async (chatId: number, text: string) => {
    posts.push({ chatId, text });
    return 100 + posts.length;
  });
  const deps: ProcessDeps = {
    world: async () => current.world,
    state,
    alerts,
    news: vi.fn(async () => [{ title: "Solana upgrade ships early", sourceName: "CoinDesk" }]),
    vote: vi.fn(async () => ({ status: "drafted" as const, squadDraftId: "draft-1" })),
    explain: createExplainer(null),
    telegram: { groupOf: async () => (current.chat === undefined ? -100123 : current.chat), post },
    voteUrl: async (id) => `https://explorer.solana.com/tx/${id}?cluster=devnet`,
    appBaseUrl: "http://localhost:3100",
    now: () => clock,
  };
  const run = () => createTreasuryProcessor(deps)(treasury, live);
  return { current, state, alerts, posts, post, deps, run, tick: (ms: number) => void (clock += ms) };
}

describe("processing a treasury", () => {
  let h: Harness;
  beforeEach(() => void (h = harness()));

  it("records a payments baseline on the first tick and alerts on the next new payment", async () => {
    h.current.world = world({ payments: [pay("a", "2026-12-03T00:00:00Z")] });
    expect(await h.run()).toMatchObject({ status: "ok", alerts: 0, baseline: true });
    expect(h.alerts.rows).toEqual([]);
    expect((await h.state.get("t1"))?.paymentCursor).toMatchObject({ key: "payment:a" });

    h.tick(300_000);
    h.current.world = world({ payments: [pay("b", "2026-12-04T09:58:00Z"), pay("a", "2026-12-03T00:00:00Z")] });
    expect(await h.run()).toMatchObject({ alerts: 1, posted: 1, baseline: false });
    expect(h.alerts.rows[0]).toMatchObject({ kind: "payment_out", telegramStatus: "posted", telegramMessageId: 101 });
    expect(h.posts[0].chatId).toBe(-100123);
    expect(h.posts[0].text).toContain("4,000 USDC went to 7Gk2…9vQp.");
    expect(h.posts[0].text).toContain("Data by CoinGecko API");
    expect(h.posts[0].text).toContain("http://localhost:3100/t/VAULT/alerts?network=devnet");
  });

  it("alerts when a rule breaks, once, drafts a vote and links it", async () => {
    h.current.world = world({ rules: [rule("broken")] });
    const first = await h.run();
    expect(first.alerts).toBe(1);
    expect(h.deps.vote).toHaveBeenCalledTimes(1);
    expect(h.alerts.rows[0]).toMatchObject({ kind: "rule_broken", squadDraftId: "draft-1", facts: { vote: { status: "drafted" } } });
    expect(h.posts[0].text).toContain("Review the draft vote: https://explorer.solana.com/tx/draft-1?cluster=devnet");

    h.tick(300_000);
    expect((await h.run()).alerts).toBe(0); // still broken: a state, not an event
    expect(h.alerts.rows).toHaveLength(1);
    expect(h.deps.vote).toHaveBeenCalledTimes(1);
  });

  it("says why there is no vote, in the alert and in the post", async () => {
    h.deps.vote = vi.fn(async () => ({ status: "none" as const, reason: "Mainnet treasuries are read-only: Thresh drafts votes only on devnet." }));
    h.current.world = world({ rules: [rule("broken")] });
    await h.run();
    expect(h.alerts.rows[0].squadDraftId).toBeNull();
    expect(h.posts[0].text).toContain("No vote was drafted: Mainnet treasuries are read-only");
  });

  it("shows a rule coming back to OK but does not post it", async () => {
    h.current.world = world({ rules: [rule("broken")] });
    await h.run();
    h.tick(300_000);
    h.current.world = world({ rules: [rule("ok")] });
    expect(await h.run()).toMatchObject({ alerts: 1, posted: 0 });
    expect(h.alerts.rows.at(-1)).toMatchObject({ kind: "rule_recovered", telegramStatus: "not_posted" });
    expect(h.posts).toHaveLength(1);
  });

  it("runs the same tick again from the same stored state without making the alert twice (a tick that died before saving its baseline)", async () => {
    h.current.world = world({ rules: [rule("ok")] });
    await h.run();
    h.tick(300_000);
    h.current.world = world({ rules: [rule("broken")] });
    const saved = await h.state.get("t1");
    expect((await h.run()).alerts).toBe(1);
    h.state.rows.set("t1", saved!); // the baseline was never saved
    expect((await h.run()).alerts).toBe(0);
    expect(h.alerts.rows.filter((a) => a.kind === "rule_broken")).toHaveLength(1);
    expect(h.posts).toHaveLength(1);
  });

  it("does not post when the treasury has no group, and does not post those alerts later", async () => {
    h.current.chat = null;
    h.current.world = world({ rules: [rule("broken")] });
    expect(await h.run()).toMatchObject({ alerts: 1, posted: 0 });
    expect(h.alerts.rows[0].telegramStatus).toBe("not_linked");
    h.current.chat = -100123;
    h.tick(300_000);
    await h.run();
    expect(h.posts).toEqual([]);
  });

  it("alerts on a big price move with the coin's news, once per day and band", async () => {
    h.current.world = world({ coins: [{ symbol: "SOL", coinId: "solana", sharePct: 55, valueUsd: 12_400, change24hPct: -12.34 }] });
    await h.run();
    expect(h.deps.news).toHaveBeenCalledWith("solana");
    expect(h.alerts.rows[0]).toMatchObject({ kind: "price_move", source: "CoinGecko · price and news", title: "SOL is down 12.3% in 24h." });
    expect(h.alerts.rows[0].body).toContain("Solana upgrade ships early");
    h.tick(300_000);
    expect((await h.run()).alerts).toBe(0);
  });

  it("still alerts on a price move when the news can't be read", async () => {
    h.deps.news = vi.fn(async () => {
      throw new Error("down");
    });
    h.current.world = world({ coins: [{ symbol: "SOL", coinId: "solana", sharePct: 55, valueUsd: 12_400, change24hPct: 15 }] });
    await h.run();
    expect(h.alerts.rows[0]).toMatchObject({ source: "CoinGecko · price" });
  });

  it("keeps the baselines when a source could not be read (null), so the next tick does not flood", async () => {
    h.current.world = world({ payments: [pay("a", "2026-12-03T00:00:00Z")], notes: [] });
    await h.run();
    h.tick(300_000);
    h.current.world = world({ payments: null, notes: ["Payments: We could not reach CoinGecko."] });
    const result = await h.run();
    expect(result.notes).toEqual(["Payments: We could not reach CoinGecko."]);
    expect((await h.state.get("t1"))?.paymentCursor).toMatchObject({ key: "payment:a" });
  });
});

describe("explaining alerts", () => {
  it("uses the model's text when its numbers come from the facts, and the template when it strays or is offline", async () => {
    const draftWorld = world({ payments: [pay("a", "2026-12-03T00:00:00Z")] });
    const next = world({ payments: [pay("b", "2026-12-04T09:58:00Z"), pay("a", "2026-12-03T00:00:00Z")] });

    for (const [narrate, expected] of [
      [async () => "Thresh saw 4,000 USDC go to a new address.", "Thresh saw 4,000 USDC go to a new address."],
      [async () => "Thresh saw 4,001 USDC go to a new address.", "4,000 USDC (about $4,000 at today's price) went to 7Gk2…9vQp. It is the first payment to this address in 30 days."],
      [async () => { throw new Error("model offline"); }, "4,000 USDC (about $4,000 at today's price) went to 7Gk2…9vQp. It is the first payment to this address in 30 days."],
    ] as const) {
      const h = harness({ world: draftWorld });
      h.deps.explain = createExplainer(narrate);
      await h.run();
      h.tick(300_000);
      h.current.world = next;
      await h.run();
      expect(h.alerts.rows[0].body).toBe(expected);
    }
  });

  it("never tells the model about the vote, so it can't narrate one", async () => {
    const seen: string[] = [];
    const explain = createExplainer(async ({ prompt }) => {
      seen.push(prompt);
      return "SOL's share is 55%, past the 40% limit.";
    });
    await explain({
      kind: "rule_broken",
      dedupeKey: "k",
      title: "Rule broken",
      source: "s",
      squadDraftId: null,
      facts: { kind: "rule_broken", ruleId: "r", ruleText: "x", now: "SOL 55%", detail: "SOL's share is 55%, past the 40% limit.", vote: { status: "none", reason: "No vote because of 99 things" } },
    });
    expect(seen[0]).not.toContain("99 things");
    expect(seen[0]).not.toContain("ruleId");
  });
});

describe("posting to Telegram", () => {
  it("retries a failed post on the next ticks, three tries at most", async () => {
    const h = harness({ world: world({ rules: [rule("broken")] }) });
    h.post.mockRejectedValue(new Error("Telegram is down"));
    expect(await h.run()).toMatchObject({ alerts: 1, posted: 0, postFailed: 1 });
    expect(h.alerts.rows[0].telegramStatus).toBe("failed_1");
    h.tick(300_000);
    await h.run();
    expect(h.alerts.rows[0].telegramStatus).toBe("failed_2");
    h.tick(300_000);
    await h.run();
    expect(h.alerts.rows[0].telegramStatus).toBe("failed_3");
    h.tick(300_000);
    await h.run();
    expect(h.post).toHaveBeenCalledTimes(3);

    h.post.mockResolvedValue(7);
    h.tick(300_000);
    await h.run();
    expect(h.post).toHaveBeenCalledTimes(3);
  });

  it("posts a failed alert once Telegram answers, and only once", async () => {
    const h = harness({ world: world({ rules: [rule("broken")] }) });
    h.post.mockRejectedValueOnce(new Error("Telegram is down"));
    await h.run();
    h.tick(300_000);
    expect(await h.run()).toMatchObject({ alerts: 0, posted: 1 });
    expect(h.alerts.rows[0]).toMatchObject({ telegramStatus: "posted", telegramMessageId: 101 });
    h.tick(300_000);
    expect((await h.run()).posted).toBe(0);
  });

  it("does not retry an alert older than a day", async () => {
    const h = harness({ world: world({ rules: [rule("broken")] }) });
    h.post.mockRejectedValue(new Error("down"));
    await h.run();
    h.tick(25 * 3600_000);
    await h.run();
    expect(h.post).toHaveBeenCalledTimes(1);
  });
});

describe("a treasury's time running out", () => {
  it("makes no side effect once its time is up", async () => {
    const h = harness({ world: world({ rules: [rule("broken")] }) });
    let calls = 0;
    const dead = { assertLive: () => { if (++calls > 1) throw new Error("late"); } };
    await expect(createTreasuryProcessor(h.deps)(treasury, dead)).rejects.toThrow("late");
    expect(h.alerts.rows).toEqual([]);
    expect(await h.state.get("t1")).toBeNull();
  });
});
