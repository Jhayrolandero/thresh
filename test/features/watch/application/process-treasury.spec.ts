import { beforeEach, describe, expect, it, vi } from "vitest";

import type { PaymentOut } from "@/features/treasury/domain/payments";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";
import { memoryAlertStore } from "@/features/watch/data/alert-repository";
import { memoryWatchStateStore } from "@/features/watch/data/watch-state-repository";
import { createExplainer } from "@/features/watch/application/explain-alert";
import { createTreasuryProcessor, type ProcessDeps, type TreasuryWorld } from "@/features/watch/application/process-treasury";
import type { RuleFacts } from "@/features/watch/domain/alert";
import { MAINNET_ONLY_LINE } from "@/features/vote-drafts/domain/vote-suggestion";
import type { UrlButton } from "@/features/telegram/domain/vote-buttons";
import { NATIVE_SOL_ADDRESS } from "@/features/treasury/domain/coin-mints";
import { suggestVote, type DraftDeps } from "@/features/vote-drafts/application/draft-vote";
import { createJupiterClient } from "@/features/vote-drafts/data/jupiter-client";
import { memoryDraftStore } from "@/features/vote-drafts/data/squad-draft-repository";
import type { SquadsReader } from "@/features/vote-drafts/data/squads-chain";
import { USDC, type HoldingsView } from "@/features/vote-drafts/domain/swap-plan";
import { voteResultOf } from "@/features/watch/application/vote-result";

import { CHECK_MULTISIG, CHECK_VAULT, fakeJupiter, recordedAlt } from "../../vote-drafts/jupiter-fixtures";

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
  let owners = 0;
  const alerts = memoryAlertStore(() => clock);
  let groupSize = 1;
  const posts: { chatId: number; text: string; buttons?: readonly UrlButton[] }[] = [];
  const post = vi.fn(async (chatId: number, text: string, buttons?: readonly UrlButton[]) => {
    posts.push({ chatId, text, buttons });
    return 100 + posts.length;
  });
  // The rules table as far as the tick uses it: switched on or off, and when armed (only an alert of that arm counts as its firing).
  const rows = new Map<string, { enabled: boolean; armedAt: number }>();
  const book = (id: string) => rows.get(id) ?? rows.set(id, { enabled: true, armedAt: 0 }).get(id)!;
  /** The rules the tick switched off, in order. */
  const switchedOff: string[] = [];
  const deps: ProcessDeps = {
    world: async () => current.world,
    state,
    alerts,
    news: vi.fn(async () => [{ title: "Solana upgrade ships early", sourceName: "CoinDesk" }]),
    vote: vi.fn(async () => ({ status: "already_open" as const, squadDraftId: "draft-1" })),
    explain: createExplainer(null),
    // Decides and writes in one step, as the repository's single UPDATE does.
    switchOffFired: vi.fn(async (_treasury: WatchedTreasury, ids: readonly string[]) => {
      const fired = ids.filter(
        (id) => book(id).enabled && alerts.rows.some((a) => a.kind === "rule_broken" && (a.facts as RuleFacts).ruleId === id && (a.facts as RuleFacts).armedAt === new Date(book(id).armedAt).toISOString()),
      );
      for (const id of fired) book(id).enabled = false;
      switchedOff.push(...fired);
      return fired;
    }),
    telegram: { groupOf: async () => (current.chat === undefined ? -100123 : current.chat), groupSize: async () => groupSize, post },
    voteUrl: async (id) => `https://explorer.solana.com/tx/${id}?cluster=devnet`,
    appBaseUrl: "http://localhost:3100",
    now: () => clock,
    newOwner: () => `owner-${++owners}`,
    leaseTtlMs: 120_000,
  };
  const run = () => createTreasuryProcessor(deps)(treasury, live);
  /** The member turns the rule on again: armed from now, so alerts made before no longer count as its firing. */
  const rearm = (id: string) => void Object.assign(book(id), { enabled: true, armedAt: clock });
  /** The rule's arm as the tick reads it (rules.armed_at, ISO). */
  const armOf = (id: string) => new Date(book(id).armedAt).toISOString();
  return { current, state, alerts, posts, post, deps, run, book, rearm, armOf, switchedOff, groupSize: (n: number) => void (groupSize = n), tick: (ms: number) => void (clock += ms) };
}

describe("processing a treasury", () => {
  let h: Harness;
  beforeEach(() => void (h = harness()));

  it("records a payments baseline on the first tick and alerts on the next new payment", async () => {
    h.current.world = world({ payments: [pay("a", "2026-12-03T00:00:00Z")] });
    expect(await h.run()).toMatchObject({ status: "ok", alerts: 0, baseline: true });
    expect(h.alerts.rows).toEqual([]);
    expect((await h.state.get("t1"))?.paymentCursor).toMatchObject({ keys: ["payment:a"] });

    h.tick(300_000);
    h.current.world = world({ payments: [pay("b", "2026-12-04T09:58:00Z"), pay("a", "2026-12-03T00:00:00Z")] });
    expect(await h.run()).toMatchObject({ alerts: 1, posted: 1, baseline: false });
    expect(h.alerts.rows[0]).toMatchObject({ kind: "payment_out", telegramStatus: "posted", telegramMessageId: 101 });
    expect(h.posts[0].chatId).toBe(-100123);
    expect(h.posts[0].text).toContain("4,000 USDC went to 7Gk2…9vQp.");
    expect(h.posts[0].text).toContain("Data by CoinGecko API");
    expect(h.posts[0].text).toContain("http://localhost:3100/t/VAULT/alerts?network=devnet");
  });

  it("names the treasury in the first line when its group follows several treasuries, and only then", async () => {
    h.current.world = world({ payments: [pay("a", "2026-12-03T00:00:00Z")] });
    await h.run();
    h.tick(300_000);
    h.groupSize(2);
    h.current.world = world({ payments: [pay("b", "2026-12-04T09:58:00Z"), pay("a", "2026-12-03T00:00:00Z")] });
    await h.run();
    expect(h.posts[0].text.split("\n")[0]).toBe("[Treasury VAULT]");
    expect(h.posts[0].text).toContain("4,000 USDC went to 7Gk2…9vQp.");
  });

  it("a group with one treasury gets the alert as before", async () => {
    h.current.world = world({ payments: [pay("a", "2026-12-03T00:00:00Z")] });
    await h.run();
    h.tick(300_000);
    h.current.world = world({ payments: [pay("b", "2026-12-04T09:58:00Z"), pay("a", "2026-12-03T00:00:00Z")] });
    await h.run();
    expect(h.posts[0].text.startsWith("[")).toBe(false);
  });

  it("a suggestion (Level 1): the alert says Thresh suggests it and links its page in the app, with no vote buttons", async () => {
    vi.mocked(h.deps.vote).mockResolvedValue({ status: "suggested", squadDraftId: "sugg-1", swap: "sell 0.01 SOL for ~1.37 USDC inside the vault (Jupiter quote 2026-12-06 10:00 UTC)" });
    h.current.world = world({ rules: [rule("broken")] });
    await h.run();
    expect(h.alerts.rows[0]).toMatchObject({ squadDraftId: "sugg-1", facts: { vote: { status: "suggested" } } });
    expect(h.posts[0].text).toContain("Thresh suggests: sell 0.01 SOL for ~1.37 USDC inside the vault (Jupiter quote 2026-12-06 10:00 UTC). A member with Propose permission creates it: http://localhost:3100/t/VAULT/votes/sugg-1?network=devnet");
    expect(h.posts[0].text).not.toContain("Review the draft vote");
    expect(h.posts[0].buttons ?? []).toEqual([]);
  });

  it("a suggestion for a share rule (vote flow design): the three lines, the limit stored in the alert's facts, and a Create proposal button to its page", async () => {
    h.deps.appBaseUrl = "https://thresh.example";
    vi.mocked(h.deps.vote).mockResolvedValue({ status: "suggested", squadDraftId: "sugg-1", swap: "sell 0.0147 SOL for ~0.88 USDC inside the vault (Jupiter quote x)", sell: "0.0147 SOL", receive: "0.88 USDC" });
    h.current.world = world({ rules: [{ ...rule("broken"), now: "SOL 84.6%", limitPct: 65 }] });
    await h.run();
    expect(h.alerts.rows[0]).toMatchObject({ facts: { limit: 65, vote: { status: "suggested", sell: "0.0147 SOL", receive: "0.88 USDC" } } });
    expect(h.posts[0].text).toContain("Rule broken: SOL is 84.6% of the treasury. Your limit is 65%.\n\nThresh suggests: sell 0.0147 SOL for about 0.88 USDC.\n\nNothing has been traded yet.");
    expect(h.posts[0].text).not.toContain("votes/sugg-1");
    expect(h.posts[0].buttons).toEqual([{ text: "Create proposal", url: "https://thresh.example/t/VAULT/votes/sugg-1?network=devnet" }]);
  });

  it("closes the open suggestions of rules that read ok or close (not broken, not unknown)", async () => {
    const closeSuggestions = vi.fn(async () => {});
    h.deps.closeSuggestions = closeSuggestions;
    h.current.world = world({ rules: [rule("ok", "r-ok"), { ...rule("ok", "r-close"), status: "close" as const }, rule("broken", "r-broken"), rule("unknown", "r-unknown")] });
    await h.run();
    expect(closeSuggestions).toHaveBeenCalledWith(expect.objectContaining({ id: "t1" }), ["r-ok", "r-close"]);
  });

  it("alerts when a rule breaks, once, finds the rule's open vote and links it", async () => {
    h.current.world = world({ rules: [rule("broken")] });
    const first = await h.run();
    expect(first.alerts).toBe(1);
    expect(h.deps.vote).toHaveBeenCalledTimes(1);
    expect(h.alerts.rows[0]).toMatchObject({ kind: "rule_broken", squadDraftId: "draft-1", facts: { vote: { status: "already_open" } } });
    expect(h.posts[0].text).toContain("Review the draft vote: https://explorer.solana.com/tx/draft-1?cluster=devnet");

    h.tick(300_000);
    expect((await h.run()).alerts).toBe(0); // still broken: a state, not an event
    expect(h.alerts.rows).toHaveLength(1);
    expect(h.deps.vote).toHaveBeenCalledTimes(1);
  });

  it("switches a price-level rule off after its alert, says so, and starts it afresh when turned on again", async () => {
    const level = { ...rule("broken"), now: "SOL $57.30", detail: "SOL's price is $57.30, past the $57 limit.", oneShot: { armedAt: h.armOf("r1") } };
    h.current.world = world({ rules: [level] });
    expect((await h.run()).alerts).toBe(1);
    expect(h.deps.vote).toHaveBeenCalledTimes(1);
    expect(h.deps.switchOffFired).toHaveBeenCalledWith(treasury, ["r1"]);
    expect(h.switchedOff).toEqual(["r1"]);
    expect(h.alerts.rows[0].dedupeKey).toBe("t1:rule_broken:r1@1970-01-01T00:00:00.000Z:first");
    expect(h.alerts.rows[0]).toMatchObject({ kind: "rule_broken", facts: { turnedOff: true, armedAt: "1970-01-01T00:00:00.000Z" } });
    expect(h.alerts.rows[0].body).toContain("Thresh turned this rule off after it fired");
    expect(h.posts[0].text).toContain("Turn it on again in the Rules tab to re-arm it.");
    expect((await h.state.get("t1"))?.ruleStatuses).toEqual({});
  });

  describe("a price-level rule fires once, tracked on the rule itself (armed_at), not in the stored statuses (user, 2026-12-06)", () => {
    const level = (status: "broken" | "ok" | "unknown", id = "r1") => ({ ...rule(status, id), now: "SOL $57.30", detail: "SOL's price is $57.30, past the $57 limit.", oneShot: { armedAt: h.armOf(id) } });
    const brokenAlerts = () => h.alerts.rows.filter((a) => a.kind === "rule_broken");

    it("retries a failed switch-off on the next tick, whatever the rule reads then, with no second alert", async () => {
      h.current.world = world({ rules: [level("broken")] });
      vi.mocked(h.deps.switchOffFired).mockRejectedValueOnce(new Error("database hiccup"));
      await expect(h.run()).rejects.toThrow("database hiccup");
      expect(brokenAlerts()).toHaveLength(1);
      expect(h.book("r1").enabled).toBe(true); // the switch-off failed

      h.tick(60_000);
      h.current.world = world({ rules: [level("ok")] }); // the price is back under the level
      expect(await h.run()).toMatchObject({ status: "ok", alerts: 0 });
      expect(h.deps.switchOffFired).toHaveBeenCalledTimes(2);
      expect(h.switchedOff).toEqual(["r1"]);
      expect(h.book("r1").enabled).toBe(false);
      expect(h.alerts.rows.map((a) => a.kind)).toEqual(["rule_broken"]); // no "back to OK" for a rule that is off
      expect((await h.state.get("t1"))?.ruleStatuses).toEqual({});
    });

    it("retries it for a rule that reads unknown, and touches only fired price-level rules", async () => {
      h.current.world = world({ rules: [level("broken", "a"), level("ok", "b"), rule("broken", "plain")] });
      vi.mocked(h.deps.switchOffFired).mockRejectedValueOnce(new Error("down"));
      await expect(h.run()).rejects.toThrow("down");
      h.tick(60_000);
      h.current.world = world({ rules: [level("unknown", "a"), level("ok", "b"), rule("broken", "plain")] });
      await h.run();
      expect(vi.mocked(h.deps.switchOffFired).mock.calls.map(([, ids]) => ids)).toEqual([["a", "b"], ["a", "b"]]); // only price-level rules are asked about
      expect(h.switchedOff).toEqual(["a"]);
      expect((await h.state.get("t1"))?.ruleStatuses).toEqual({ [`b@${h.armOf("b")}`]: "ok", plain: "broken" });
    });

    it("a tick that died after the switch-off, before saving its baseline, does not switch a rule off again once it is turned on again", async () => {
      h.current.world = world({ rules: [level("broken")] });
      const save = h.state.save;
      h.state.save = async () => {
        h.state.save = save;
        throw new Error("baseline not saved");
      };
      await expect(h.run()).rejects.toThrow("baseline not saved");
      expect(brokenAlerts()).toHaveLength(1);
      expect(h.book("r1").enabled).toBe(false); // switched off before the tick died

      h.tick(60_000);
      h.rearm("r1"); // the price has recovered, and the member turns it on again
      h.current.world = world({ rules: [level("ok")] });
      expect(await h.run()).toMatchObject({ status: "ok", alerts: 0 });
      expect(h.switchedOff).toEqual(["r1"]); // not again
      expect(h.book("r1").enabled).toBe(true);
      h.tick(60_000);
      await h.run();
      expect(h.book("r1").enabled).toBe(true);
    });

    it("turned on again, a new crossing fires once and switches it off once", async () => {
      h.current.world = world({ rules: [level("broken")] });
      await h.run();
      expect(brokenAlerts()).toHaveLength(1);
      expect(h.book("r1").enabled).toBe(false);

      h.tick(60_000);
      h.rearm("r1");
      h.current.world = world({ rules: [level("ok")] });
      await h.run();
      expect(h.switchedOff).toEqual(["r1"]);

      h.tick(60_000);
      h.current.world = world({ rules: [level("broken")] }); // crosses the level again
      expect((await h.run()).alerts).toBe(1);
      expect(brokenAlerts()).toHaveLength(2);
      expect(h.switchedOff).toEqual(["r1", "r1"]);
      expect(h.book("r1").enabled).toBe(false);

      h.tick(60_000);
      h.current.world = world({ rules: [] }); // off: not read
      expect((await h.run()).alerts).toBe(0);
      expect(brokenAlerts()).toHaveLength(2);
      expect(h.switchedOff).toEqual(["r1", "r1"]);
    });

    it("a tick that died before saving its baseline can't hide a new crossing once the rule is turned on again: the arm is in the alert's key", async () => {
      h.current.world = world({ rules: [level("broken")] });
      const save = h.state.save;
      h.state.save = async () => {
        h.state.save = save;
        throw new Error("baseline not saved");
      };
      await expect(h.run()).rejects.toThrow("baseline not saved");
      expect(h.book("r1").enabled).toBe(false);

      h.tick(60_000);
      h.rearm("r1");
      h.current.world = world({ rules: [level("broken")] }); // crossed again before any tick saved a baseline: same baseline time
      expect((await h.run()).alerts).toBe(1);
      expect(brokenAlerts().map((a) => a.dedupeKey)).toEqual([`t1:rule_broken:r1@${new Date(0).toISOString()}:first`, `t1:rule_broken:r1@${h.armOf("r1")}:first`]);
      expect(h.switchedOff).toEqual(["r1", "r1"]);
      expect(h.book("r1").enabled).toBe(false);
    });

    it("a status kept under the arm before is not the new arm's: turned on again, a broken reading is a new break", async () => {
      // "broken" stored for the arm before: a tick whose switch-off lost the race with the member turning the rule on again.
      await h.state.save({ treasuryId: "t1", paymentCursor: null, ruleStatuses: { [`r1@${h.armOf("r1")}`]: "broken" }, lastTickAt: new Date(NOW) });
      h.tick(60_000);
      h.rearm("r1");
      h.current.world = world({ rules: [level("broken")] }); // still past the level under the new arm
      expect((await h.run()).alerts).toBe(1);
      expect(brokenAlerts()[0].dedupeKey).toBe(`t1:rule_broken:r1@${h.armOf("r1")}:${new Date(NOW).toISOString()}`);
      expect(h.switchedOff).toEqual(["r1"]);
      expect((await h.state.get("t1"))?.ruleStatuses).toEqual({});
    });
  });

  it("leaves other rules on after they break, and says nothing of it", async () => {
    h.current.world = world({ rules: [rule("broken")] });
    await h.run();
    expect(h.deps.switchOffFired).not.toHaveBeenCalled();
    expect(h.alerts.rows[0].body).not.toContain("turned this rule off");
    expect(h.alerts.rows[0].facts).not.toHaveProperty("turnedOff");
  });

  it("does not switch a price-level rule off while it holds, or when it comes back", async () => {
    const level = (status: "ok" | "broken") => ({ ...rule(status), oneShot: { armedAt: h.armOf("r1") } });
    h.current.world = world({ rules: [level("ok")] });
    await h.run();
    expect(h.switchedOff).toEqual([]);
    expect(h.book("r1").enabled).toBe(true);
  });

  it("a price-level tick run again from the same stored state makes no second alert and has nothing left to switch off", async () => {
    const level = { ...rule("broken"), oneShot: { armedAt: h.armOf("r1") } };
    h.current.world = world({ rules: [level] });
    const before = await h.state.get("t1");
    await h.run();
    await h.state.save({ treasuryId: "t1", paymentCursor: before?.paymentCursor ?? null, ruleStatuses: before?.ruleStatuses ?? {}, lastTickAt: before?.lastTickAt ?? null });
    await h.run();
    expect(h.alerts.rows.filter((a) => a.kind === "rule_broken")).toHaveLength(1);
    expect(h.switchedOff).toEqual(["r1"]);
  });

  it("puts a Vote button under a rule alert with a drafted vote only when the app has a public address; the text link always stays", async () => {
    h.current.world = world({ rules: [rule("broken")] });
    await h.run();
    // APP_BASE_URL unset: localhost, which Telegram can't open, so no button (and devnet has no Squads view).
    expect(h.posts[0].buttons).toEqual([]);
    expect(h.posts[0].text).toContain("Review the draft vote: https://explorer.solana.com/tx/draft-1?cluster=devnet");

    const public_ = harness({ world: world({ rules: [rule("broken")] }) });
    public_.deps.appBaseUrl = "https://thresh.example/";
    await public_.run();
    expect(public_.posts[0].buttons).toEqual([{ text: "Vote", url: "https://thresh.example/t/VAULT/votes/draft-1?network=devnet" }]);

    const miniApp = harness({ world: world({ rules: [rule("broken")] }) });
    miniApp.deps.miniAppUrl = "https://t.me/thresh_treasury_bot/vote";
    await miniApp.run();
    expect(miniApp.posts[0].buttons).toEqual([{ text: "Vote", url: "https://t.me/thresh_treasury_bot/vote?startapp=draft-1" }]);
  });

  it("gives a payment alert no buttons", async () => {
    h.deps.appBaseUrl = "https://thresh.example";
    h.current.world = world({ payments: [pay("a", "2026-12-03T00:00:00Z")] });
    await h.run();
    h.tick(300_000);
    h.current.world = world({ payments: [pay("b", "2026-12-04T09:58:00Z"), pay("a", "2026-12-03T00:00:00Z")] });
    await h.run();
    expect(h.posts[0].buttons).toEqual([]);
  });

  it("says why there is no vote, in the alert and in the post", async () => {
    h.deps.vote = vi.fn(async () => ({ status: "none" as const, reason: MAINNET_ONLY_LINE }));
    h.current.world = world({ rules: [rule("broken")] });
    await h.run();
    expect(h.alerts.rows[0].squadDraftId).toBeNull();
    expect(h.posts[0].text).toContain("No vote was drafted: Thresh drafts votes on mainnet only.");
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
    expect((await h.state.get("t1"))?.paymentCursor).toMatchObject({ keys: ["payment:a"] });
  });
});

describe("payments flood", () => {
  it("alerts on 11 new payments over two ticks: ten now, the eleventh next, none lost or doubled", async () => {
    const at = (i: number) => new Date(Date.UTC(2026, 11, 3, i)).toISOString();
    const h = harness({ world: world({ payments: [pay("old", "2026-12-02T00:00:00Z")] }) });
    await h.run(); // baseline
    h.tick(300_000);
    h.current.world = world({ payments: [pay("old", "2026-12-02T00:00:00Z"), ...Array.from({ length: 11 }, (_, i) => pay(`n${i}`, at(i)))].reverse() });
    expect(await h.run()).toMatchObject({ alerts: 10, deferredPayments: 1 });
    expect((await h.state.get("t1"))?.paymentCursor).toEqual({ time: new Date(at(9)), keys: ["payment:n9"] });
    h.tick(300_000);
    expect(await h.run()).toMatchObject({ alerts: 1, deferredPayments: 0 });
    h.tick(300_000);
    expect((await h.run()).alerts).toBe(0);
    expect(h.alerts.rows.filter((a) => a.kind === "payment_out")).toHaveLength(11);
    expect(new Set(h.alerts.rows.map((a) => a.dedupeKey)).size).toBe(11);
  });

  it("alerts on a transfer indexed late with the cursor's own timestamp", async () => {
    const h = harness({ world: world({ payments: [pay("a", "2026-12-03T00:00:00Z")] }) });
    await h.run();
    h.tick(300_000);
    h.current.world = world({ payments: [pay("late", "2026-12-03T00:00:00Z"), pay("a", "2026-12-03T00:00:00Z")] });
    expect(await h.run()).toMatchObject({ alerts: 1 });
    expect(h.alerts.rows[0].dedupeKey).toBe("t1:payment:late");
  });
});

describe("two ticks on one treasury", () => {
  const brokenWorld = () => world({ rules: [rule("broken")] });

  it("leaves a treasury to the tick already working on it: nothing is drafted, stored or posted twice", async () => {
    const h = harness({ world: brokenWorld() });
    let open!: () => void;
    const gate = new Promise<void>((resolve) => (open = resolve));
    const slowWorld = h.deps.world;
    h.deps.world = async (t) => {
      await gate;
      return slowWorld(t);
    };
    const first = h.run();
    await Promise.resolve();
    const second = await h.run();
    expect(second).toMatchObject({ status: "busy", alerts: 0, posted: 0 });
    open();
    expect(await first).toMatchObject({ status: "ok", alerts: 1, posted: 1 });
    expect(h.posts).toHaveLength(1);
    expect(h.deps.vote).toHaveBeenCalledTimes(1);
    expect(h.alerts.rows).toHaveLength(1);
  });

  it("gives the treasury back after a good tick, and after one that fails", async () => {
    const h = harness({ world: brokenWorld() });
    expect((await h.run()).status).toBe("ok");
    h.tick(300_000);
    h.deps.world = async () => {
      throw new Error("down");
    };
    await expect(h.run()).rejects.toThrow("down");
    h.tick(300_000);
    h.deps.world = async () => h.current.world;
    expect((await h.run()).status).toBe("ok");
  });

  it("takes the treasury over when the tick holding it died and its lease ran out", async () => {
    const h = harness({ world: brokenWorld() });
    expect(await h.state.claim("t1", "dead-tick", new Date(NOW), 120_000)).toBe(true); // never released
    expect((await h.run()).status).toBe("busy");
    h.tick(120_001);
    expect(await h.run()).toMatchObject({ status: "ok", alerts: 1 });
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

/**
 * The automatic draft when a rule breaks (brief, 2026-12-06): with the real suggestion path behind the tick and Thresh's
 * own key funded and propose-only on the Squad (the case that used to create a proposal), the alert and the post carry a
 * suggestion with a Create proposal button, and nothing is created on chain: the store holds one suggestion, no pending
 * or submitted row.
 */
describe("the automatic draft on a rule breaking is a suggestion", () => {
  const THRESH = "4Bdm9XBxe9RJqEUdskBuhvEuH9nmHd4oZedh3oKYwucg";
  const MEMBER = "EyCaVTrqM7H93RazvTFj8CKyWMQcar2MpM4DNNkzsS1q";
  const HOLDINGS: HoldingsView = {
    totalValueUsd: 1.24,
    positions: [
      { mint: NATIVE_SOL_ADDRESS, symbol: "SOL", decimals: 9, amountRaw: BigInt(15_000_000), valueUsd: 0.99, stable: false },
      { mint: USDC.mint, symbol: "USDC", decimals: 6, amountRaw: BigInt(250_000), valueUsd: 0.25, stable: true },
    ],
  };
  const mainnet: WatchedTreasury = { ...treasury, address: CHECK_VAULT, network: "mainnet", multisigAddress: CHECK_MULTISIG };

  function realTick() {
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
    const h = harness({ world: world({ rules: [rule("broken")] }) });
    h.deps.appBaseUrl = "https://thresh.example";
    h.deps.vote = vi.fn(async (t: WatchedTreasury, ruleId: string) => {
      const outcome = await suggestVote(draftDeps, { id: t.id, network: t.network, address: t.address, multisig: t.multisigAddress }, { ruleId, ruleText: "Keep at least 30% in stablecoins", now: "20.1%", shareCap: null, stableFloor: { sharePct: 20.1, minPct: 30 } }, HOLDINGS);
      return voteResultOf(outcome, async () => null);
    });
    return { h, store, run: () => createTreasuryProcessor(h.deps)(mainnet, live) };
  }

  it("stores a suggestion, links its page with a Create proposal button, and creates nothing on chain", async () => {
    const { h, store, run } = realTick();
    expect((await run()).alerts).toBe(1);
    expect(store.rows.map((r) => r.status)).toEqual(["suggested"]);
    expect(store.rows[0]).toMatchObject({ transactionIndex: null, proposalPda: null, signature: null, createdBy: null });
    expect(h.alerts.rows[0]).toMatchObject({ kind: "rule_broken", squadDraftId: store.rows[0].id, facts: { vote: { status: "suggested" } } });
    expect(h.posts[0].text).toContain("Thresh suggests:");
    expect(h.posts[0].text).not.toMatch(/Review the draft vote|Vote drafted/);
    expect(h.posts[0].buttons).toEqual([{ text: "Create proposal", url: `https://thresh.example/t/${CHECK_VAULT}/votes/${store.rows[0].id}` }]);
  });

  it("on devnet the automatic draft is refused with the mainnet-only line, and nothing is stored", async () => {
    const { h, store } = realTick();
    const devnet: WatchedTreasury = { ...mainnet, network: "devnet" };
    await createTreasuryProcessor(h.deps)(devnet, live);
    expect(store.rows).toHaveLength(0);
    expect(h.alerts.rows[0].squadDraftId).toBeNull();
    expect(h.posts[0].text).toContain(MAINNET_ONLY_LINE);
  });
});
