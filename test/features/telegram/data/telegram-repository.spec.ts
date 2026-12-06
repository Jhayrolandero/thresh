import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as schema from "@/features/treasury/data/db/schema";
import { linkCodes, telegramActions, telegramChoices, telegramLinks, treasuries } from "@/features/treasury/data/db/schema";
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
      expect(await repo.redeemCode("7GK2-4821", at(1))).toMatchObject({ treasuryId: pyth });
      expect(await repo.redeemCode("7GK2-4821", at(2))).toBeNull();
    });

    it("a code made on the web keeps the wallet that asked for it, and redeeming returns it", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "WALL-0001", expiresAt: at(10), issuedByWallet: WALLET });
      expect(await repo.redeemCode("WALL-0001", at(1))).toEqual({ treasuryId: pyth, issuedByWallet: WALLET });
    });

    it("an expired or unknown code does not work, and expiry is checked at the moment given", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "7GK2-4821", expiresAt: at(10) });
      expect(await repo.redeemCode("7GK2-4821", at(10))).toBeNull(); // 10:00 exactly is already over
      expect(await repo.redeemCode("ZZZZ-0000", at(1))).toBeNull();
      expect(await repo.redeemCode("7GK2-4821", at(9))).toMatchObject({ treasuryId: pyth }); // the failed tries used nothing
    });

    it("two groups sending the same code: one wins", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "7GK2-4821", expiresAt: at(10) });
      const results = await Promise.all([repo.redeemCode("7GK2-4821", at(1)), repo.redeemCode("7GK2-4821", at(1))]);
      expect(results.filter((r) => r?.treasuryId === pyth)).toHaveLength(1);
    });

    it("live codes live side by side: a second tab or telegram:check does not kill the first", async () => {
      await repo.issueCode({ treasuryId: pyth, code: "AAAA-1111", expiresAt: at(10), now: at(0) });
      await repo.issueCode({ treasuryId: pyth, code: "CCCC-3333", expiresAt: at(11), now: at(1) });
      await repo.issueCode({ treasuryId: other, code: "BBBB-2222", expiresAt: at(10), now: at(1) });
      expect(await repo.redeemCode("AAAA-1111", at(2))).toMatchObject({ treasuryId: pyth });
      expect(await repo.redeemCode("CCCC-3333", at(2))).toMatchObject({ treasuryId: pyth });
      expect(await repo.redeemCode("BBBB-2222", at(2))).toMatchObject({ treasuryId: other });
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
      expect(await repo.listByChat(SUPERGROUP)).toEqual([link]);
      expect(await repo.findByTreasury(other)).toBeNull();
      expect(await repo.listByChat(-5)).toEqual([]);
    });

    it("one group per treasury: linking again replaces the group", async () => {
      await repo.link({ treasuryId: pyth, chatId: -1, chatTitle: "Old group", now: at(0) });
      await repo.link({ treasuryId: pyth, chatId: -2, chatTitle: "New group", now: at(5) });
      expect(await repo.findByTreasury(pyth)).toMatchObject({ chatId: -2, chatTitle: "New group" });
      expect(await repo.listByChat(-1)).toEqual([]);
      expect(await db.select().from(telegramLinks)).toHaveLength(1);
    });

    it("a group may follow several treasuries: linking one more keeps the others, the first linked first", async () => {
      await repo.link({ treasuryId: other, chatId: -1, chatTitle: "Group", now: at(5) });
      await repo.link({ treasuryId: pyth, chatId: -1, chatTitle: "Group", now: at(0) });
      expect((await repo.listByChat(-1)).map((l) => l.treasuryId)).toEqual([pyth, other]);
      expect(await repo.findByTreasury(pyth)).toMatchObject({ chatId: -1 });
    });

    it("moving one treasury to another group leaves the group's other treasuries", async () => {
      await repo.link({ treasuryId: pyth, chatId: -1, chatTitle: "Group", now: at(0) });
      await repo.link({ treasuryId: other, chatId: -1, chatTitle: "Group", now: at(1) });
      await repo.link({ treasuryId: pyth, chatId: -2, chatTitle: "Elsewhere", now: at(2) });
      expect((await repo.listByChat(-1)).map((l) => l.treasuryId)).toEqual([other]);
      expect((await repo.listByChat(-2)).map((l) => l.treasuryId)).toEqual([pyth]);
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

  describe("pending actions", () => {
    const action = { kind: "rename" as const, label: "Ops Squad" };
    const create = (expiresInMin = 10) => repo.createAction({ treasuryId: pyth, chatId: SUPERGROUP, requestedBy: 501, action, expiresAt: at(expiresInMin) });

    it("stores a proposal as pending and reads it back", async () => {
      const made = await create();
      expect(made).toMatchObject({ treasuryId: pyth, chatId: SUPERGROUP, requestedBy: 501, status: "pending", messageId: null, action });
      await repo.setActionMessage(made.id, 4_000_000_000);
      expect(await repo.getAction(made.id)).toMatchObject({ id: made.id, messageId: 4_000_000_000, status: "pending" });
      expect(await repo.getAction("3f2b8c1e-5d4a-4e6b-9c7d-0a1b2c3d4e5f")).toBeNull();
    });

    it("the first claim wins: a second tap, or the other button, gets nothing", async () => {
      const { id } = await create();
      expect(await repo.claimAction(id, "running", 501, at(1))).toMatchObject({ id, status: "running" });
      expect(await repo.claimAction(id, "running", 502, at(1))).toBeNull();
      expect(await repo.claimAction(id, "cancelled", 502, at(1))).toBeNull();
      expect(await repo.getAction(id)).toMatchObject({ status: "running" });
    });

    it("cannot be claimed at or after its expiry, and expiring is one-way", async () => {
      const { id } = await create(10);
      expect(await repo.claimAction(id, "running", 501, at(10))).toBeNull();
      expect(await repo.expireAction(id, at(9))).toBe(false);
      expect(await repo.expireAction(id, at(11))).toBe(true);
      expect(await repo.expireAction(id, at(11))).toBe(false);
      expect(await repo.getAction(id)).toMatchObject({ status: "expired" });
    });

    it("finishing records how a claimed action ended, once", async () => {
      const { id } = await create();
      await repo.finishAction(id, "saved", at(1));
      expect(await repo.getAction(id)).toMatchObject({ status: "pending" }); // not claimed: nothing to finish
      await repo.claimAction(id, "running", 501, at(1));
      await repo.finishAction(id, "saved", at(2));
      await repo.finishAction(id, "failed", at(3));
      expect(await repo.getAction(id)).toMatchObject({ status: "saved" });
    });

    it("goes with its treasury", async () => {
      const { id } = await create();
      await db.delete(treasuries).where(eq(treasuries.id, pyth));
      expect(await repo.getAction(id)).toBeNull();
    });

    it("an action whose stored JSON is not a known change reads as missing", async () => {
      const { id } = await create();
      await db.update(telegramActions).set({ action: { kind: "send_money", to: "x" } }).where(eq(telegramActions.id, id));
      expect(await repo.getAction(id)).toBeNull();
    });
  });

  describe("treasury choices", () => {
    const ask = (over: Partial<Parameters<typeof repo.createChoice>[0]> = {}) =>
      repo.createChoice({ chatId: SUPERGROUP, askedBy: 501, messageId: 42, text: "keep 30% in stablecoins", replyTo: { text: "an alert", messageId: 7 }, treasuryIds: [pyth, other], expiresAt: at(10), now: at(0), ...over });

    it("keeps the question, the reply context and the likely treasuries in order", async () => {
      const made = await ask();
      expect(made).toMatchObject({ chatId: SUPERGROUP, askedBy: 501, messageId: 42, text: "keep 30% in stablecoins", replyTo: { text: "an alert", messageId: 7 }, treasuryIds: [pyth, other], status: "pending", expiresAt: at(10) });
      expect(await repo.getChoice(made.id)).toEqual(made);
      expect(await repo.getChoice("00000000-0000-4000-8000-000000000000")).toBeNull();
    });

    it("keeps a question with no reply context and no sender", async () => {
      const made = await ask({ replyTo: null, askedBy: null });
      expect(await repo.getChoice(made.id)).toMatchObject({ replyTo: null, askedBy: null });
    });

    it("is claimed once: the first tap wins, later taps and an expired one get nothing", async () => {
      const made = await ask();
      const [first, second] = await Promise.all([repo.claimChoice(made.id, at(1)), repo.claimChoice(made.id, at(1))]);
      expect([first, second].filter(Boolean)).toHaveLength(1);
      expect((await repo.getChoice(made.id))?.status).toBe("picked");
      expect(await repo.claimChoice(made.id, at(2))).toBeNull();
      const late = await ask();
      expect(await repo.claimChoice(late.id, at(10))).toBeNull();
    });

    describe("a \"Which rule?\" question (kind vote_rule or change_rule, in the same table)", () => {
      const rules = [{ id: "r1", text: "Keep SOL under 40%" }, { id: "r2", text: "Keep 30% in stablecoins" }];
      const ruleAsk = (choice: Parameters<typeof repo.createRuleChoice>[0]["choice"] = { action: "vote", network: "devnet", rules }) =>
        repo.createRuleChoice({ chatId: SUPERGROUP, askedBy: 501, messageId: 42, text: "draft a vote", treasuryId: pyth, choice, expiresAt: at(10), now: at(0) });

      it("keeps the rules, what was asked for and the treasury, and reads them back", async () => {
        const vote = await ruleAsk();
        expect(vote).toMatchObject({ kind: "vote_rule", chatId: SUPERGROUP, askedBy: 501, messageId: 42, treasuryId: pyth, network: "devnet", action: "vote", rules, status: "pending", expiresAt: at(10) });
        expect(await repo.getChoice(vote.id)).toEqual(vote);
        for (const action of ["pause", "resume", "delete"] as const) {
          const change = await ruleAsk({ action, network: "mainnet", rules });
          expect(await repo.getChoice(change.id)).toMatchObject({ kind: "change_rule", action, network: "mainnet", rules });
        }
      });

      it("is claimed once like the treasury question, and swept with it", async () => {
        const made = await ruleAsk();
        const [first, second] = await Promise.all([repo.claimChoice(made.id, at(1)), repo.claimChoice(made.id, at(1))]);
        expect([first, second].filter(Boolean)).toHaveLength(1);
        expect(first ?? second).toMatchObject({ kind: "vote_rule", status: "picked" });
        const old = await ruleAsk();
        await ask({ now: at(11), expiresAt: at(21) });
        expect(await repo.getChoice(old.id)).toBeNull();
      });

      it("a stored part that cannot be read reads as missing", async () => {
        const made = await ruleAsk();
        await db.update(telegramChoices).set({ ruleChoice: { rules: "nope" } }).where(eq(telegramChoices.id, made.id));
        expect(await repo.getChoice(made.id)).toBeNull();
      });

      it("with a request key it is stored once: a retried step gets the same question back, picker message included", async () => {
        const first = await repo.createRuleChoice({ chatId: SUPERGROUP, askedBy: 501, messageId: 42, text: "draft a vote", treasuryId: pyth, choice: { action: "vote", network: "devnet", rules }, expiresAt: at(10), now: at(0), requestKey: "step_01:picker" });
        expect(first.pickerMessageId).toBeNull();
        await repo.setChoiceMessage(first.id, 901);
        const again = await repo.createRuleChoice({ chatId: SUPERGROUP, askedBy: 501, messageId: 42, text: "draft a vote", treasuryId: pyth, choice: { action: "vote", network: "devnet", rules }, expiresAt: at(10), now: at(0), requestKey: "step_01:picker" });
        expect(again).toMatchObject({ id: first.id, pickerMessageId: 901 });
        const other = await repo.createRuleChoice({ chatId: SUPERGROUP, askedBy: 501, messageId: 42, text: "draft a vote", treasuryId: pyth, choice: { action: "vote", network: "devnet", rules }, expiresAt: at(10), now: at(0), requestKey: "step_02:picker" });
        expect(other.id).not.toBe(first.id);
        expect(await db.select().from(telegramChoices).where(eq(telegramChoices.requestKey, "step_01:picker"))).toHaveLength(1);
      });

      it("a treasury question is keyed the same way; without a key every call is a new question", async () => {
        const first = await ask({ requestKey: "step_01:picker" });
        expect((await ask({ requestKey: "step_01:picker" })).id).toBe(first.id);
        expect((await ask()).id).not.toBe((await ask()).id);
      });

      it("a treasury question has no rule part and keeps reading as one", async () => {
        const made = await ask();
        expect(made.kind).toBe("treasury");
        expect(await repo.getChoice(made.id)).toEqual(made);
      });
    });

    it("sweeps the chat's expired questions when a new one is made, and no other chat's", async () => {
      const old = await ask({ expiresAt: at(5) });
      const elsewhere = await ask({ chatId: -77, expiresAt: at(5) });
      await ask({ now: at(6), expiresAt: at(16) });
      expect(await repo.getChoice(old.id)).toBeNull();
      expect(await repo.getChoice(elsewhere.id)).not.toBeNull();
    });
  });
});
