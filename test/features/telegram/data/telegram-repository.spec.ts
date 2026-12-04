import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as schema from "@/features/treasury/data/db/schema";
import { linkCodes, telegramLinks, treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { LinkCodeTakenError, TelegramRepository } from "@/features/telegram/data/telegram-repository";

const WALLET = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const VAULT = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
/** PGlite starts slowly when the machine is busy. */
const HOOK_TIMEOUT_MS = 30_000;
const T0 = new Date("2026-12-04T10:00:00Z");
const at = (minutes: number) => new Date(T0.getTime() + minutes * 60_000);
/** A supergroup id: far past 32 bits and negative. */
const SUPERGROUP = -1003141592653;

describe("TelegramRepository (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const treasuryRepo = new TreasuryRepository(db);
  const repo = new TelegramRepository(db);
  let pyth: string;
  let other: string;

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(treasuries); // links and codes go with their treasury
    pyth = (await treasuryRepo.watch({ address: WALLET, network: "mainnet", kind: "wallet" })).id;
    other = (await treasuryRepo.watch({ address: VAULT, network: "devnet", kind: "squads_vault" })).id;
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  describe("link codes", () => {
    it("a code works once, for its treasury", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "7GK2-4821", expiresAt: at(10) });
      expect(await repo.redeemCode("7GK2-4821", at(1))).toBe(pyth);
      expect(await repo.redeemCode("7GK2-4821", at(2))).toBeNull();
    });

    it("an expired or unknown code does not work, and expiry is checked at the moment given", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "7GK2-4821", expiresAt: at(10) });
      expect(await repo.redeemCode("7GK2-4821", at(10))).toBeNull(); // 10:00 exactly is already over
      expect(await repo.redeemCode("ZZZZ-0000", at(1))).toBeNull();
      expect(await repo.redeemCode("7GK2-4821", at(9))).toBe(pyth); // the failed tries used nothing
    });

    it("two groups sending the same code: one wins", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "7GK2-4821", expiresAt: at(10) });
      const results = await Promise.all([repo.redeemCode("7GK2-4821", at(1)), repo.redeemCode("7GK2-4821", at(1))]);
      expect(results.filter((r) => r === pyth)).toHaveLength(1);
    });

    it("live codes live side by side: a second tab or telegram:check does not kill the first", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "AAAA-1111", expiresAt: at(10), now: at(0) });
      await repo.issueCode({ treasuryId: pyth, code: "CCCC-3333", expiresAt: at(11), now: at(1) });
      await repo.issueCode({ treasuryId: other, code: "BBBB-2222", expiresAt: at(10), now: at(1) });
      expect(await repo.redeemCode("AAAA-1111", at(2))).toBe(pyth);
      expect(await repo.redeemCode("CCCC-3333", at(2))).toBe(pyth);
      expect(await repo.redeemCode("BBBB-2222", at(2))).toBe(other);
    });

    it("issuing sweeps the treasury's used and expired codes, and only its own", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "EXPD-0001", expiresAt: at(10), now: at(0) });
      await repo.issueCode({ treasuryId: pyth, code: "USED-0002", expiresAt: at(30), now: at(0) });
      await repo.issueCode({ treasuryId: other, code: "OTHR-0003", expiresAt: at(10), now: at(0) });
      await repo.redeemCode("USED-0002", at(1));
      await repo.issueCode({ treasuryId: pyth, code: "NEWW-0004", expiresAt: at(31), now: at(20) });
      const left = (await db.select().from(linkCodes)).map((r) => r.code).sort();
      expect(left).toEqual(["NEWW-0004", "OTHR-0003"]);
    });

    it("a code that is already taken says so", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "AAAA-1111", expiresAt: at(10) });
      await expect(repo.issueCode({ treasuryId: other, code: "AAAA-1111", expiresAt: at(10) })).rejects.toBeInstanceOf(LinkCodeTakenError);
    });
  });

  describe("links", () => {
    it("links a treasury to a group and finds it from both sides", async () => {
      const link = await repo.link({ treasuryId: pyth, chatId: SUPERGROUP, chatTitle: "Studio team", now: at(0) });
      expect(link).toEqual({ treasuryId: pyth, chatId: SUPERGROUP, chatTitle: "Studio team", linkedAt: at(0) });
      expect(await repo.findByTreasury(pyth)).toEqual(link);
      expect(await repo.findByChat(SUPERGROUP)).toEqual(link);
      expect(await repo.findByTreasury(other)).toBeNull();
      expect(await repo.findByChat(-5)).toBeNull();
    });

    it("one group per treasury: linking again replaces the group", async () => {
      await repo.link({ treasuryId: pyth, chatId: -1, chatTitle: "Old group", now: at(0) });
      await repo.link({ treasuryId: pyth, chatId: -2, chatTitle: "New group", now: at(5) });
      expect(await repo.findByTreasury(pyth)).toMatchObject({ chatId: -2, chatTitle: "New group" });
      expect(await repo.findByChat(-1)).toBeNull();
      expect(await db.select().from(telegramLinks)).toHaveLength(1);
    });

    it("a group on two treasuries answers for the newest link", async () => {
      await repo.link({ treasuryId: pyth, chatId: -1, chatTitle: "Group", now: at(0) });
      await repo.link({ treasuryId: other, chatId: -1, chatTitle: "Group", now: at(5) });
      expect((await repo.findByChat(-1))?.treasuryId).toBe(other);
    });

    it("unlink removes the link and says whether there was one", async () => {
      await repo.link({ treasuryId: pyth, chatId: -1, chatTitle: "Group", now: at(0) });
      expect(await repo.unlink(pyth)).toBe(true);
      expect(await repo.findByTreasury(pyth)).toBeNull();
      expect(await repo.unlink(pyth)).toBe(false);
    });

    it("links and codes go when their treasury goes", async () => {
      await repo.link({ treasuryId: pyth, chatId: -1, chatTitle: "Group", now: at(0) });
      await repo.issueCode({ treasuryId: pyth, code: "AAAA-1111", expiresAt: at(10) });
      await treasuryRepo.remove(WALLET, "mainnet");
      expect(await db.select().from(telegramLinks)).toHaveLength(0);
      expect(await db.select().from(linkCodes)).toHaveLength(0);
    });
  });
});
