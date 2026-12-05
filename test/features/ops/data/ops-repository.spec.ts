import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ActivityRepository } from "@/features/ops/data/activity-repository";
import { OpsRepository } from "@/features/ops/data/ops-repository";
import { ACTIVITY_PAGE_SIZE } from "@/features/ops/domain/activity";
import { USERS_PAGE_SIZE } from "@/features/ops/domain/admin-query";
import type { TelegramStatus } from "@/features/watch/domain/alert";
import { WatchStateRepository } from "@/features/watch/data/watch-state-repository";
import * as schema from "@/features/treasury/data/db/schema";
import { activityEvents, alerts, appUsers, squadDrafts, telegramActions, telegramLinks, treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";

const MAYA = "H4kPmaya111111111111111111111111111111v9Xe";
const SAM = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
const PYTH = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const JITO = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
const HOOK_TIMEOUT_MS = 30_000;
const NOW = new Date("2026-12-05T12:00:00Z").getTime();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000);

describe("OpsRepository and ActivityRepository (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const ops = new OpsRepository(db);
  const activity = new ActivityRepository(db);
  const treasuryRepo = new TreasuryRepository(db);
  let pyth: string;
  let jito: string;

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(activityEvents);
    await db.delete(appUsers);
    await db.delete(treasuries);
    pyth = (await treasuryRepo.watch({ address: PYTH, network: "mainnet", kind: "wallet", label: "Pyth ops" })).id;
    jito = (await treasuryRepo.watch({ address: JITO, network: "devnet", kind: "squads_vault" })).id;
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  describe("recording", () => {
    it("a batch is one write: all its events, and the wallet's last seen moves once", async () => {
      await activity.insert({ action: "login", wallet: MAYA }, ago(60));
      await activity.insert(
        [
          { action: "watch", wallet: MAYA, treasury: { id: pyth } },
          { action: "rule_add", wallet: MAYA, treasury: { id: pyth }, detail: "Keep 30% in stables" },
          { action: "rule_add", wallet: MAYA, treasury: { id: pyth }, detail: "Max 40% in one coin" },
        ],
        ago(5),
      );
      expect((await db.select().from(activityEvents)).map((e) => e.action).sort()).toEqual(["login", "rule_add", "rule_add", "watch"]);
      const [user] = await db.select().from(appUsers);
      expect(user.loginCount).toBe(1);
      expect(user.lastSeenAt).toEqual(ago(5));
      await expect(activity.insert([], ago(1))).resolves.toBeUndefined();
    });

    it("a login makes the user and each later login counts one more and moves last seen", async () => {
      await activity.insert({ action: "login", wallet: MAYA }, ago(60));
      await activity.insert({ action: "login", wallet: MAYA }, ago(5));
      const [user] = await db.select().from(appUsers);
      expect(user).toMatchObject({ wallet: MAYA, loginCount: 2 });
      expect(user.firstSeenAt.getTime()).toBe(ago(60).getTime());
      expect(user.lastSeenAt.getTime()).toBe(ago(5).getTime());
    });

    it("another action moves last seen of a known wallet and makes no user of an unknown one", async () => {
      await activity.insert({ action: "login", wallet: MAYA }, ago(60));
      await activity.insert({ action: "rename", wallet: MAYA, treasury: { id: pyth }, detail: "Pyth ops" }, ago(1));
      await activity.insert({ action: "rename", wallet: SAM, treasury: { id: pyth } }, ago(1));
      const users = await db.select().from(appUsers);
      expect(users).toHaveLength(1);
      expect(users[0].lastSeenAt.getTime()).toBe(ago(1).getTime());
    });

    it("finds a treasury by address and network inside the insert, and keeps a Telegram user", async () => {
      await activity.insert({ action: "telegram_link", wallet: MAYA, telegramUserId: 501, treasury: { address: JITO, network: "devnet" } }, ago(1));
      await activity.insert({ action: "rename", wallet: MAYA, treasury: { address: JITO, network: "mainnet" } }, ago(2)); // not watched on mainnet
      const rows = await db.select().from(activityEvents).orderBy(activityEvents.createdAt);
      expect(rows.map((r) => r.treasuryId)).toEqual([null, jito]);
      expect(rows[1].telegramUserId).toBe(501);
    });

    it("a removed treasury leaves its events", async () => {
      await activity.insert({ action: "watch", wallet: MAYA, treasury: { id: pyth } }, ago(1));
      await db.delete(treasuries).where(eq(treasuries.id, pyth));
      expect(await db.select().from(activityEvents)).toMatchObject([{ action: "watch", treasuryId: null }]);
    });
  });

  describe("users", () => {
    it("counts total, active in 24 h, new this week and watched treasuries", async () => {
      await activity.insert({ action: "login", wallet: MAYA }, new Date(NOW - 3 * 60_000)); // now-ish
      await activity.insert({ action: "login", wallet: SAM }, new Date(NOW - 10 * 24 * 3_600_000)); // old
      await activity.insert({ action: "login", wallet: "Gm2R" + "x".repeat(40) }, new Date(NOW - 30 * 3_600_000)); // a day and a bit ago, this week
      expect(await ops.userTiles(NOW)).toEqual({ total: 3, active24h: 1, newThisWeek: 2, treasuriesWatched: 2 });
    });

    it("lists wallets newest seen first with their counts, the newest edited treasury and their last 5 actions", async () => {
      await activity.insert({ action: "login", wallet: MAYA }, ago(300));
      await activity.insert({ action: "rule_add", wallet: MAYA, treasury: { id: pyth }, detail: "Keep 30% in stables" }, ago(100));
      await activity.insert({ action: "rule_add", wallet: MAYA, treasury: { id: pyth }, detail: "Max 40% in one coin" }, ago(90));
      await activity.insert({ action: "rename", wallet: MAYA, treasury: { id: jito }, detail: "Jito Foundation" }, ago(80));
      await activity.insert({ action: "telegram_link", wallet: MAYA, telegramUserId: 7, treasury: { id: jito } }, ago(70));
      await activity.insert({ action: "watch", wallet: MAYA, treasury: { id: jito } }, ago(60));
      await activity.insert({ action: "login", wallet: SAM }, ago(10));

      const everyone = await ops.listUsers({ search: "", page: 1, pageSize: USERS_PAGE_SIZE });
      expect(everyone.matching).toBe(2);
      const [first, second] = everyone.rows;
      expect(first.wallet).toBe(SAM);
      expect(first).toMatchObject({ loginCount: 1, rulesAdded: 0, telegramGroups: 0, treasuriesEdited: { count: 0, latest: null } });
      expect(second).toMatchObject({ wallet: MAYA, rulesAdded: 2, telegramGroups: 1 });
      expect(second.treasuriesEdited.count).toBe(2); // pyth (rules) and jito (rename); a watch or a link is not an edit
      expect(second.treasuriesEdited.latest?.address).toBe(JITO);
      expect(second.lastActions.map((a) => a.action)).toEqual(["watch", "telegram_link", "rename", "rule_add", "rule_add"]); // 5 of 6, newest first
      expect(second.lastActions[2].treasury?.address).toBe(JITO);
    });
  });

  describe("users: search and pages are done in SQL", () => {
    const wallet = (n: number) => `W${String(n).padStart(3, "0")}${"k".repeat(38)}`;

    it("finds a wallet that is beyond the first page, in any case, by a piece of its address", async () => {
      const total = USERS_PAGE_SIZE + 20;
      // wallet(0) is the oldest seen, so it is on the last page of the unfiltered list
      for (let i = 0; i < total; i += 1) await activity.insert({ action: "login", wallet: wallet(i) }, new Date(NOW - (total - i) * 60_000));

      const firstPage = await ops.listUsers({ search: "", page: 1, pageSize: USERS_PAGE_SIZE });
      expect(firstPage.rows).toHaveLength(USERS_PAGE_SIZE);
      expect(firstPage.matching).toBe(total);
      expect(firstPage.rows.map((u) => u.wallet)).not.toContain(wallet(0));

      const found = await ops.listUsers({ search: "w000", page: 1, pageSize: USERS_PAGE_SIZE });
      expect(found.matching).toBe(1);
      expect(found.rows.map((u) => u.wallet)).toEqual([wallet(0)]);
      expect(found.rows[0].lastActions.map((a) => a.action)).toEqual(["login"]);
    });

    it("pages the matches newest seen first, and the tiles still count everyone", async () => {
      const total = USERS_PAGE_SIZE + 20;
      for (let i = 0; i < total; i += 1) await activity.insert({ action: "login", wallet: wallet(i) }, new Date(NOW - (total - i) * 60_000));
      const second = await ops.listUsers({ search: "", page: 2, pageSize: USERS_PAGE_SIZE });
      expect(second.rows).toHaveLength(20);
      expect(second.rows[0].wallet).toBe(wallet(19));
      expect((await ops.listUsers({ search: "", page: 3, pageSize: USERS_PAGE_SIZE })).rows).toEqual([]);
      expect((await ops.userTiles(NOW)).total).toBe(total);
      expect((await ops.listUsers({ search: "kkkk", page: 1, pageSize: 10 })).matching).toBe(total);
    });

    it("takes the search as text: % and _ match themselves, nothing else", async () => {
      await activity.insert({ action: "login", wallet: MAYA }, ago(1));
      await activity.insert({ action: "login", wallet: SAM }, ago(2));
      for (const search of ["%", "_", "\\", "H4kP%", "%v9Xe"]) {
        expect(await ops.listUsers({ search, page: 1, pageSize: USERS_PAGE_SIZE })).toEqual({ rows: [], matching: 0 });
      }
    });
  });

  describe("activity feed", () => {
    it("lists newest first, filters by action group, and pages at 50 with a flag for more", async () => {
      for (let i = 0; i < ACTIVITY_PAGE_SIZE + 5; i += 1) await activity.insert({ action: "login", wallet: MAYA }, new Date(NOW - i * 1000));
      await activity.insert({ action: "vote_draft", wallet: SAM, treasury: { id: jito } }, ago(500));

      const all = await ops.listActivity("all", 1);
      expect(all.rows).toHaveLength(ACTIVITY_PAGE_SIZE);
      expect(all.hasMore).toBe(true);
      expect(all.rows[0].createdAt.getTime()).toBeGreaterThan(all.rows[1].createdAt.getTime());
      const second = await ops.listActivity("all", 2);
      expect(second.rows).toHaveLength(6);
      expect(second.hasMore).toBe(false);

      const votes = await ops.listActivity("votes", 1);
      expect(votes.rows).toMatchObject([{ action: "vote_draft", wallet: SAM, treasury: { address: JITO } }]);
      expect((await ops.listActivity("telegram", 1)).rows).toEqual([]);
    });
  });

  describe("watch loop", () => {
    it("lists every treasury with its state, and clears a lease only once it has run out", async () => {
      const state = new WatchStateRepository(db);
      await state.claim(jito, "tick-a", new Date(NOW - 10 * 60_000), 60_000); // ran out 9 minutes ago
      await state.claim(pyth, "tick-b", new Date(NOW), 120_000); // live
      await state.saveError(jito, "Timed out after 30s");

      const rows = await ops.watchLoop();
      expect(rows).toHaveLength(2);
      expect(rows.find((r) => r.treasuryId === jito)).toMatchObject({ lastError: "Timed out after 30s", leaseUntil: new Date(NOW - 9 * 60_000) });

      expect(await state.clearStaleLease(pyth, new Date(NOW + 1000))).toBe(false); // a live tick holds it
      expect(await state.clearStaleLease(jito, new Date(NOW))).toBe(true);
      expect(await state.clearStaleLease(jito, new Date(NOW))).toBe(false); // already free
      expect((await ops.watchLoop()).find((r) => r.treasuryId === jito)?.leaseUntil).toBeNull();
      expect((await ops.watchLoop()).find((r) => r.treasuryId === pyth)?.leaseUntil).not.toBeNull();
    });
  });

  describe("alerts, Telegram and drafts", () => {
    const alertRow = (treasuryId: string, n: number, status: TelegramStatus) => ({
      treasuryId,
      kind: "payment_out" as const,
      dedupeKey: `k${n}`,
      title: `Payment ${n}`,
      body: "b",
      facts: {},
      source: "s",
      telegramStatus: status,
      createdAt: ago(n),
    });

    it("counts alerts by status and lists the newest failed posts with whether their treasury is still linked", async () => {
      await db.insert(telegramLinks).values({ treasuryId: pyth, chatId: -100, chatTitle: "Pyth Ops" });
      await db.insert(alerts).values([alertRow(pyth, 1, "failed_3"), alertRow(jito, 2, "failed_1"), alertRow(pyth, 3, "posted"), alertRow(pyth, 4, "posted"), alertRow(jito, 5, "not_linked")]);
      const counts = await ops.alertStatusCounts();
      expect(counts.get("posted")).toBe(2);
      expect(counts.get("failed_3")).toBe(1);
      const failed = await ops.newestFailedPosts();
      expect(failed.map((f) => [f.title, f.status, f.linked])).toEqual([
        ["Payment 1", "failed_3", true],
        ["Payment 2", "failed_1", false],
      ]);
      const [row] = await db.select().from(alerts).where(eq(alerts.dedupeKey, "k1"));
      expect(await ops.retryCandidate(row.id)).toMatchObject({ status: "failed_3", linked: true });
      expect(await ops.retryCandidate("00000000-0000-4000-8000-000000000000")).toBeNull();
    });

    it("counts pending and expired Telegram proposals by time, and lists the groups", async () => {
      await db.insert(telegramLinks).values({ treasuryId: jito, chatId: -200, chatTitle: "Jito Ops" });
      const base = { treasuryId: pyth, chatId: -100, requestedBy: 1, action: {} };
      await db.insert(telegramActions).values([
        { ...base, status: "pending", expiresAt: new Date(NOW + 60_000) },
        { ...base, status: "pending", expiresAt: new Date(NOW - 60_000) }, // ran out, not yet marked
        { ...base, status: "expired", expiresAt: new Date(NOW - 120_000) },
        { ...base, status: "saved", expiresAt: new Date(NOW - 120_000) },
      ]);
      expect(await ops.telegramActionCounts(NOW)).toEqual({ pending: 1, expired: 2 });
      expect(await ops.telegramLinks()).toMatchObject([{ chatTitle: "Jito Ops", treasury: { address: JITO } }]);
    });

    it("counts drafts by status and lists the newest with their rule", async () => {
      await db.insert(squadDrafts).values([
        { treasuryId: pyth, multisig: "m", transactionIndex: 1, proposalPda: "p1", status: "submitted", createdAt: ago(5) },
        { treasuryId: jito, multisig: "m", transactionIndex: 2, proposalPda: "p2", status: "failed", createdAt: ago(1) },
      ]);
      expect(Object.fromEntries(await ops.draftStatusCounts())).toEqual({ submitted: 1, failed: 1 });
      expect((await ops.recentDrafts()).map((d) => [d.treasury.address, d.network, d.status])).toEqual([
        [JITO, "devnet", "failed"],
        [PYTH, "mainnet", "submitted"],
      ]);
    });
  });
});
