import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as schema from "@/features/treasury/data/db/schema";
import { alerts, squadDrafts, treasuries, watchState } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { SquadDraftRepository } from "@/features/vote-drafts/data/squad-draft-repository";
import { AlertRepository, type AlertToStore } from "@/features/watch/data/alert-repository";
import { WatchStateRepository } from "@/features/watch/data/watch-state-repository";

const VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const MULTISIG = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
/** PGlite starts slowly when the machine is busy. */
const HOOK_TIMEOUT_MS = 30_000;

describe("alerts and watch state (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const treasuryRepo = new TreasuryRepository(db);
  const alertRepo = new AlertRepository(db);
  const stateRepo = new WatchStateRepository(db);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(alerts);
    await db.delete(squadDrafts);
    await db.delete(treasuries);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  const seed = () => treasuryRepo.watch({ address: VAULT, network: "devnet", kind: "squads_vault", multisigAddress: MULTISIG });
  const item = (key: string, over: Partial<AlertToStore> = {}): AlertToStore => ({
    kind: "rule_broken",
    dedupeKey: key,
    title: "Rule broken",
    body: "SOL is 100%.",
    facts: { kind: "rule_broken", ruleId: "r", ruleText: "x", now: "SOL 100%", detail: "d", vote: { status: "drafted" } },
    source: "Rule check · CoinGecko data",
    squadDraftId: null,
    telegramStatus: "pending",
    ...over,
  });

  it("stores an alert once: the same dedupe key is not stored again, and only new ones come back", async () => {
    const t = await seed();
    expect((await alertRepo.insertNew(t.id, [item("k1"), item("k2")])).map((a) => a.dedupeKey).sort()).toEqual(["k1", "k2"]);
    expect((await alertRepo.insertNew(t.id, [item("k1"), item("k3")])).map((a) => a.dedupeKey)).toEqual(["k3"]);
    expect(await alertRepo.insertNew(t.id, [])).toEqual([]);
    expect(await db.select().from(alerts)).toHaveLength(3);
  });

  it("finds the treasury whose alert was posted as this message of this chat, among the given treasuries", async () => {
    const t = await seed();
    const [stored] = await alertRepo.insertNew(t.id, [item("a")]);
    await alertRepo.markPosted(stored.id, 4242, -1001);
    expect(await alertRepo.treasuryOfPost(-1001, 4242, [t.id])).toBe(t.id);
    expect(await alertRepo.treasuryOfPost(-1001, 4242, ["00000000-0000-4000-8000-000000000000"])).toBeNull();
    expect(await alertRepo.treasuryOfPost(-1001, 4242, [])).toBeNull();
    expect(await alertRepo.treasuryOfPost(-1001, 1, [t.id])).toBeNull();
    // The same message id in another chat is another message: a treasury that moved groups can't claim it.
    expect(await alertRepo.treasuryOfPost(-2002, 4242, [t.id])).toBeNull();
    // An alert posted before the chat was kept (null) matches nothing.
    const [older] = await alertRepo.insertNew(t.id, [item("old")]);
    await db.update(alerts).set({ telegramStatus: "posted", telegramMessageId: 99 }).where(eq(alerts.id, older.id));
    expect(await alertRepo.treasuryOfPost(-1001, 99, [t.id])).toBeNull();
  });

  it("lists alerts newest first with the draft vote they link to", async () => {
    const t = await seed();
    const drafts = new SquadDraftRepository(db);
    const draft = await drafts.reserve({ treasuryId: t.id, ruleId: null, multisig: MULTISIG, transactionIndex: 3, proposalPda: "pda-3" });
    await drafts.markSent(draft!.id, "sig-3");
    await alertRepo.insertNew(t.id, [item("old")]);
    await new Promise((r) => setTimeout(r, 5));
    await alertRepo.insertNew(t.id, [item("new", { squadDraftId: draft!.id })]);
    const list = await alertRepo.listWithDrafts(t.id, 10);
    expect(list.map((a) => a.dedupeKey)).toEqual(["new", "old"]);
    expect(list[0].draft).toEqual({ signature: "sig-3", proposalPda: "pda-3" });
    expect(list[1].draft).toBeNull();
    expect(await alertRepo.draftUrl(draft!.id)).toBe("https://explorer.solana.com/tx/sig-3?cluster=devnet");
  });

  it("lists a treasury's alerts since a time, newest first, at most the limit, and none of another treasury's", async () => {
    const t = await seed();
    const other = await treasuryRepo.watch({ address: VAULT, network: "mainnet", kind: "squads_vault", multisigAddress: MULTISIG });
    const stored = await alertRepo.insertNew(t.id, [item("a"), item("b"), item("c"), item("d")]);
    await alertRepo.insertNew(other.id, [item("elsewhere")]);
    const at = (key: string, ms: number) => db.update(alerts).set({ createdAt: new Date(ms) }).where(eq(alerts.id, stored.find((s) => s.dedupeKey === key)!.id));
    await Promise.all([at("a", 1_000), at("b", 5_000), at("c", 9_000), at("d", 7_000)]);
    await db.update(alerts).set({ createdAt: new Date(8_000) }).where(eq(alerts.treasuryId, other.id));

    expect((await alertRepo.listSince(t.id, 4_000, 10)).map((a) => a.dedupeKey)).toEqual(["c", "d", "b"]);
    expect((await alertRepo.listSince(t.id, 4_000, 2)).map((a) => a.dedupeKey)).toEqual(["c", "d"]);
    expect(await alertRepo.listSince(t.id, 10_000, 10)).toEqual([]);
  });

  it("finds alerts still to post: pending or failed fewer than three times, made since the cutoff", async () => {
    const t = await seed();
    const stored = await alertRepo.insertNew(t.id, [item("a"), item("b"), item("c"), item("d"), item("e")]);
    const id = (key: string) => stored.find((s) => s.dedupeKey === key)!.id;
    await alertRepo.setStatus(id("b"), "failed_2");
    await alertRepo.setStatus(id("c"), "failed_3");
    await alertRepo.markPosted(id("d"), 4_000_000_001, -1001);
    await alertRepo.setStatus(id("e"), "not_linked");
    const due = await alertRepo.awaitingPost(t.id, Date.now() - 3600_000);
    expect(due.map((a) => a.dedupeKey).sort()).toEqual(["a", "b"]);
    expect(await alertRepo.awaitingPost(t.id, Date.now() + 1000)).toEqual([]);
    const posted = (await db.select().from(alerts)).find((a) => a.dedupeKey === "d");
    expect(posted).toMatchObject({ telegramStatus: "posted", telegramMessageId: 4_000_000_001 });
  });

  it("keeps an alert when its draft is deleted, and drops alerts and state with their treasury", async () => {
    const t = await seed();
    const draft = await new SquadDraftRepository(db).reserve({ treasuryId: t.id, ruleId: null, multisig: MULTISIG, transactionIndex: 3, proposalPda: "pda-3" });
    await alertRepo.insertNew(t.id, [item("k", { squadDraftId: draft!.id })]);
    await stateRepo.save({ treasuryId: t.id, paymentCursor: null, ruleStatuses: {}, lastTickAt: new Date() });
    await db.delete(squadDrafts);
    expect((await db.select().from(alerts))[0].squadDraftId).toBeNull();
    await treasuryRepo.remove(VAULT, "devnet");
    expect(await db.select().from(alerts)).toEqual([]);
    expect(await stateRepo.get(t.id)).toBeNull();
  });

  it("stores the baseline and reads it back; an error keeps the baseline", async () => {
    const t = await seed();
    expect(await stateRepo.get(t.id)).toBeNull();
    const tickAt = new Date("2026-12-04T10:00:00Z");
    await stateRepo.save({ treasuryId: t.id, paymentCursor: { time: new Date("2026-12-03T00:00:00Z"), keys: ["payment:a"] }, ruleStatuses: { r1: "broken", r2: "ok" }, lastTickAt: tickAt });
    await stateRepo.saveError(t.id, "CoinGecko is down (Error)");
    expect(await stateRepo.get(t.id)).toEqual({
      treasuryId: t.id,
      paymentCursor: { time: new Date("2026-12-03T00:00:00Z"), keys: ["payment:a"] },
      ruleStatuses: { r1: "broken", r2: "ok" },
      lastTickAt: tickAt,
      lastError: "CoinGecko is down (Error)",
    });
    await stateRepo.save({ treasuryId: t.id, paymentCursor: { time: null, keys: [] }, ruleStatuses: {}, lastTickAt: tickAt });
    expect((await stateRepo.get(t.id))?.lastError).toBeNull();
  });

  it("starts a state from an error alone: no baseline yet", async () => {
    const t = await seed();
    await stateRepo.saveError(t.id, "boom");
    expect(await stateRepo.get(t.id)).toEqual({ treasuryId: t.id, paymentCursor: null, ruleStatuses: {}, lastTickAt: null, lastError: "boom" });
  });

  describe("the treasury lease", () => {
    const at = new Date("2026-12-04T10:00:00Z");
    const later = (ms: number) => new Date(at.getTime() + ms);

    it("is taken by one owner at a time, in one statement, and given back only by its owner", async () => {
      const t = await seed();
      expect(await stateRepo.claim(t.id, "a", at, 60_000)).toBe(true);
      expect(await stateRepo.claim(t.id, "b", later(1000), 60_000)).toBe(false);
      await stateRepo.release(t.id, "b"); // not the owner: no effect
      expect(await stateRepo.claim(t.id, "b", later(2000), 60_000)).toBe(false);
      await stateRepo.release(t.id, "a");
      expect(await stateRepo.claim(t.id, "b", later(3000), 60_000)).toBe(true);
    });

    it("runs out: a stale claim is taken over after its time", async () => {
      const t = await seed();
      expect(await stateRepo.claim(t.id, "dead", at, 60_000)).toBe(true);
      expect(await stateRepo.claim(t.id, "b", later(59_000), 60_000)).toBe(false);
      expect(await stateRepo.claim(t.id, "b", later(61_000), 60_000)).toBe(true);
      const [row] = await db.select().from(watchState).where(eq(watchState.treasuryId, t.id));
      expect(row.leaseOwner).toBe("b");
    });

    it("lets only one of several simultaneous claims win", async () => {
      const t = await seed();
      const claims = await Promise.all(["a", "b", "c", "d"].map((owner) => stateRepo.claim(t.id, owner, at, 60_000)));
      expect(claims.filter(Boolean)).toHaveLength(1);
    });

    it("does not touch the baseline: a claim keeps it, and saving a baseline keeps the lease", async () => {
      const t = await seed();
      await stateRepo.save({ treasuryId: t.id, paymentCursor: { time: at, keys: ["payment:a", "payment:b"] }, ruleStatuses: { r1: "ok" }, lastTickAt: at });
      expect(await stateRepo.claim(t.id, "a", at, 60_000)).toBe(true);
      expect((await stateRepo.get(t.id))?.paymentCursor).toEqual({ time: at, keys: ["payment:a", "payment:b"] });
      await stateRepo.save({ treasuryId: t.id, paymentCursor: { time: at, keys: ["payment:c"] }, ruleStatuses: {}, lastTickAt: at });
      await stateRepo.saveError(t.id, "boom");
      expect(await stateRepo.claim(t.id, "b", later(1000), 60_000)).toBe(false);
    });

    it("claims a treasury that has no state row yet, and a claim leaves it without a baseline", async () => {
      const t = await seed();
      expect(await stateRepo.claim(t.id, "a", at, 60_000)).toBe(true);
      expect((await stateRepo.get(t.id))?.paymentCursor).toBeNull();
    });
  });
});
