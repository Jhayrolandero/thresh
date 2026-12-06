import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { ProposedAction } from "@/features/agent/domain/proposed-action";
import type { AskThresh, GroupAnswer } from "@/features/telegram/application/ask-thresh";
import type { RecordActivity } from "@/features/ops/application/record-activity";
import type { RuleSnapshot } from "@/features/rules/domain/snapshot";
import { executeAction, type ExecuteDeps } from "@/features/telegram/application/execute-action";
import { createCallbackHandler } from "@/features/telegram/application/handle-callback";
import { createMessageHandler } from "@/features/telegram/application/handle-message";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import {
  ADMIN_CHECK_FAILED_LINE,
  HANDLED_LINE,
  NOT_ADMIN_TAP_LINE,
  STALE_BUTTON_LINE,
  UNLINKED_TAP_LINE,
} from "@/features/telegram/domain/copy";
import { ACTION_TTL_MS, EXPIRED_TEXT, proposalText } from "@/features/telegram/domain/pending-action";
import type { VoteDraft } from "@/features/vote-drafts/domain/vote-draft";

import { coin, snapshot } from "../../rules/domain/snapshot-builder";
import { ADMIN, HOOK_TIMEOUT_MS, MEMBER, OTHER_ADMIN, T0, WALLET, fakeApi, mention, proposes, stableRuleAction, tap, testDatabase } from "./fakes";

const CHAT = -1003141592653;

const DRAFT_ID = "2b7c9a51-0d2e-4f43-9b8a-5c1d2e3f4a5b";
const DRAFT: VoteDraft = {
  draftId: DRAFT_ID,
  ruleId: null,
  network: "devnet",
  multisig: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc",
  transactionIndex: 7,
  proposalPda: "pda",
  signature: "sig",
  explorerUrl: "https://explorer.solana.com/tx/sig?cluster=devnet",
  squadsUrl: null,
  threshold: 2,
  voters: 2,
  proposal: { status: "Active", approvals: 0, rejections: 0 },
  transfer: null,
  swap: null,
  action: null,
  memo: null,
};

/** The message handler proposes, the callback handler confirms: real repositories on in-process Postgres, a fake Telegram, no model. */
describe("Save and Cancel taps (real repositories, fake Telegram)", () => {
  const database = testDatabase();
  let treasuryId: string;
  let clock = T0;
  let api: ReturnType<typeof fakeApi>;
  let ask: ReturnType<typeof vi.fn<AskThresh>>;
  let work: Promise<void>[];
  let draftVote: ReturnType<typeof vi.fn<ExecuteDeps["draftVote"]>>;
  let record: ReturnType<typeof vi.fn<RecordActivity>>;
  let handleMessage: ReturnType<typeof createMessageHandler>;
  let handleCallback: ReturnType<typeof createCallbackHandler>;

  const settle = () => Promise.all(work);
  /** An admin asks, the bot shows a proposal: its buttons. */
  async function propose(answer: GroupAnswer) {
    ask.mockResolvedValueOnce(answer);
    await handleMessage(mention("please change something"));
    await settle();
    return api.buttons.at(-1)!;
  }
  /** The treasury as the tick reads it now: SOL at a price with a share of the treasury. */
  let treasuryNow: RuleSnapshot;
  const treasuryAt = (price: number, sharePct = 20): RuleSnapshot => snapshot({ coins: [coin({ symbol: "SOL", sharePct, priceUsd: price }), coin({ symbol: "USDC", sharePct: 100 - sharePct, stable: true, priceUsd: 1 })] });
  const rules = () => database.rules.listByTreasury(treasuryId);

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    treasuryNow = treasuryAt(55);
    await database.reset();
    treasuryId = (await database.treasuries.watch({ address: WALLET, network: "devnet", kind: "wallet", label: "Studio treasury" })).id;
    await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    clock = T0;
    api = fakeApi();
    ask = vi.fn<AskThresh>();
    work = [];
    draftVote = vi.fn<ExecuteDeps["draftVote"]>(async () => ({ status: "drafted", draft: DRAFT }));
    record = vi.fn<RecordActivity>(async () => undefined);
    handleMessage = createMessageHandler({
      bot: { id: 777, username: "thresh_treasury_bot" },
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      ask,
      limiter: createChatLimiter({ now: () => clock }),
      now: () => clock,
      background: (w) => work.push(w),
    });
    const executeDeps = {
      manage: { treasuries: database.treasuries, rules: database.rules, snapshot: async () => treasuryNow },
      treasuries: database.treasuries,
      draftVote,
      record,
      voteLinks: { appBaseUrl: "https://thresh.example", miniAppUrl: null },
    };
    handleCallback = createCallbackHandler({
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      execute: (target, action, by) => executeAction(executeDeps, target, action, by),
      now: () => clock,
      background: (w) => work.push(w),
    });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  /** A proposal's message once it has an outcome: what was proposed stays, the outcome comes under it. */
  const kept = (action: ProposedAction, outcome: string) => `${proposalText(action)}\n\n${outcome}`;
  const RENAME: ProposedAction = { kind: "rename", label: "Ops Squad" };
  const VOTE: ProposedAction = { kind: "draft_vote", ruleId: "11111111-1111-4111-8111-111111111111", ruleText: "Keep SOL low", network: "devnet" };

  describe("Save", () => {
    it("adds the rule, edits the message to Saved by @admin, and the rule is in the database", async () => {
      const rule = stableRuleAction();
      const buttons = await propose(proposes(rule));
      await handleCallback(tap(buttons.save));
      await settle();

      const stored = await rules();
      expect(stored).toHaveLength(1);
      expect(stored[0]).toMatchObject({ text: rule.text, check: rule.check, enabled: true, addedBy: "you" });
      expect(api.edits).toEqual([{ chatId: CHAT, messageId: buttons.messageId, text: kept(rule, `Saved by @maya\nAdded: "${rule.text}"`) }]);
      expect(api.answers.at(-1)).toMatchObject({ text: "Saving…" });
    });

    it("any admin can tap, not only the one who asked; one without a username is named by their name", async () => {
      const buttons = await propose(proposes({ kind: "rename", label: "Ops Squad" }));
      await handleCallback(tap(buttons.save, OTHER_ADMIN));
      await settle();
      expect((await database.treasuries.get(WALLET, "devnet"))?.label).toBe("Ops Squad");
      expect(api.edits[0].text).toBe(kept(RENAME, 'Saved by Noor Ali\nTreasury renamed to "Ops Squad"'));
    });

    it("won't resume a price-level rule that would be broken at once, and says where the price is (user, 2026-12-06)", async () => {
      const check = { version: 1, mode: "all", terms: [{ type: "metric", signal: "coin_price_usd", coin: "SOL", op: "<", threshold: 57 }] };
      const [added] = await database.rules.add(treasuryId, [{ text: "if SOL reaches $57", check: check as never, addedBy: "you" }]);
      await database.rules.setEnabled(treasuryId, added.id, false);
      const resume = async () => {
        const buttons = await propose(proposes({ kind: "set_rule_enabled", ruleId: added.id, ruleText: added.text, enabled: true }));
        await handleCallback(tap(buttons.save));
        await settle();
      };
      treasuryNow = treasuryAt(60);
      await resume();
      expect((await rules())[0].enabled).toBe(false);
      expect(api.edits.at(-1)?.text).toContain("SOL is still above $57; change the level or wait until it's back under.");
      treasuryNow = treasuryAt(55);
      await resume();
      expect((await rules())[0].enabled).toBe(true);
    });

    it("pauses, resumes and deletes a rule by its id", async () => {
      const [added] = await database.rules.add(treasuryId, [{ text: stableRuleAction().text, check: stableRuleAction().check, addedBy: "you" }]);
      const change = async (action: ProposedAction) => {
        const buttons = await propose(proposes(action));
        await handleCallback(tap(buttons.save));
        await settle();
      };
      await change({ kind: "set_rule_enabled", ruleId: added.id, ruleText: added.text, enabled: false });
      expect((await rules())[0].enabled).toBe(false);
      await change({ kind: "set_rule_enabled", ruleId: added.id, ruleText: added.text, enabled: true });
      expect((await rules())[0].enabled).toBe(true);
      await change({ kind: "delete_rule", ruleId: added.id, ruleText: added.text });
      expect(await rules()).toEqual([]);
      expect(api.edits.map((e) => e.text.split("\n\n")[1].split("\n")[1].split(":")[0])).toEqual(["Paused", "Resumed", "Deleted"]);
    });

    it("drafts the vote through the vote-drafts entry point for the group's own treasury and shows the proposal link", async () => {
      const buttons = await propose(proposes({ kind: "draft_vote", ruleId: "11111111-1111-4111-8111-111111111111", ruleText: "Keep SOL low", network: "devnet" }));
      await handleCallback(tap(buttons.save));
      await settle();
      expect(draftVote).toHaveBeenCalledWith({ address: WALLET, network: "devnet" }, "11111111-1111-4111-8111-111111111111");
      expect(api.edits[0].text).toBe(kept(VOTE, `Saved by @maya\nVote drafted (proposal 7, 0 of 2 votes)\n${DRAFT.explorerUrl}`));
      // A devnet vote: the Vote link button only (app.squads.so has no devnet view).
      expect(api.edits[0].buttons).toEqual([{ text: "Vote", url: `https://thresh.example/t/${WALLET}/votes/${DRAFT_ID}?network=devnet` }]);
    });

    it("puts the Vote button under 'A vote for this rule is already open' too, and none under a rule change", async () => {
      draftVote.mockResolvedValueOnce({ status: "already_open", draft: DRAFT });
      const vote = await propose(proposes({ kind: "draft_vote", ruleId: "11111111-1111-4111-8111-111111111111", ruleText: "Keep SOL low", network: "devnet" }));
      await handleCallback(tap(vote.save));
      await settle();
      expect(api.edits[0].text).toContain("A vote for this rule is already open");
      expect(api.edits[0].buttons?.map((b) => b.text)).toEqual(["Vote"]);

      const rule = await propose(proposes(stableRuleAction()));
      await handleCallback(tap(rule.save));
      await settle();
      expect(api.edits[1].buttons).toBeUndefined();
    });

    it("a vote the drafter refuses is not shown as saved", async () => {
      draftVote.mockResolvedValueOnce({ status: "refused", reason: "That rule isn't broken now." });
      const buttons = await propose(proposes({ kind: "draft_vote", ruleId: "r", ruleText: "Keep SOL low", network: "devnet" }));
      await handleCallback(tap(buttons.save));
      await settle();
      expect(api.edits[0].text).toBe(kept({ kind: "draft_vote", ruleId: "r", ruleText: "Keep SOL low", network: "devnet" }, "Couldn't save: That rule isn't broken now."));
      expect(await database.telegram.getAction(buttons.save.split(":")[1])).toMatchObject({ status: "failed" });
    });

    it("a rule that already exists fails with the web's own message, and the action is spent", async () => {
      const rule = stableRuleAction();
      await database.rules.add(treasuryId, [{ text: rule.text, check: rule.check, addedBy: "you" }]);
      const buttons = await propose(proposes(rule));
      await handleCallback(tap(buttons.save));
      await settle();
      expect(api.edits[0].text).toBe(kept(rule, "Couldn't save: This treasury already has that rule."));
      await handleCallback(tap(buttons.save, ADMIN, { id: "again" }));
      expect(api.answers.at(-1)).toMatchObject({ text: HANDLED_LINE });
    });

    it("never runs a stored change whose check no longer parses", async () => {
      const broken = { ...stableRuleAction(), check: { version: 1, mode: "all", terms: [{ type: "send_money" }] } as never };
      const buttons = await propose(proposes(broken));
      await handleCallback(tap(buttons.save));
      await settle();
      expect(await rules()).toEqual([]);
      expect(api.edits[0].text).toBe(kept(broken, "Couldn't save: That rule's check is not valid."));
    });
  });

  describe("the activity log", () => {
    const target = () => ({ address: WALLET, network: "devnet" });

    it("notes each saved change as done by the Telegram user who tapped Save, on the group's treasury", async () => {
      const rule = stableRuleAction();
      const added = await propose(proposes(rule));
      await handleCallback(tap(added.save, OTHER_ADMIN));
      await settle();
      expect(record).toHaveBeenLastCalledWith({ action: "rule_add", detail: rule.text, telegramUserId: OTHER_ADMIN.id, treasury: target() });

      const rename = await propose(proposes({ kind: "rename", label: "Ops Squad" }));
      await handleCallback(tap(rename.save));
      await settle();
      expect(record).toHaveBeenLastCalledWith({ action: "rename", detail: "Ops Squad", telegramUserId: ADMIN.id, treasury: target() });

      const [stored] = await rules();
      for (const [change, expected] of [
        [{ kind: "set_rule_enabled", ruleId: stored.id, ruleText: stored.text, enabled: false }, "rule_pause"],
        [{ kind: "set_rule_enabled", ruleId: stored.id, ruleText: stored.text, enabled: true }, "rule_resume"],
        [{ kind: "delete_rule", ruleId: stored.id, ruleText: stored.text }, "rule_delete"],
      ] as const) {
        const buttons = await propose(proposes(change));
        await handleCallback(tap(buttons.save));
        await settle();
        expect(record).toHaveBeenLastCalledWith(expect.objectContaining({ action: expected, detail: stored.text, telegramUserId: ADMIN.id }));
      }
    });

    it("notes a vote only when one was drafted: not one that was already open, not a refused one", async () => {
      const draft = { kind: "draft_vote", ruleId: "11111111-1111-4111-8111-111111111111", ruleText: "Keep SOL low", network: "devnet" } as const;
      const first = await propose(proposes(draft));
      await handleCallback(tap(first.save));
      await settle();
      expect(record).toHaveBeenCalledTimes(1);
      expect(record).toHaveBeenLastCalledWith({ action: "vote_draft", detail: "Keep SOL low", telegramUserId: ADMIN.id, treasury: target() });

      draftVote.mockResolvedValueOnce({ status: "already_open", draft: DRAFT });
      const open = await propose(proposes(draft));
      await handleCallback(tap(open.save));
      await settle();
      draftVote.mockResolvedValueOnce({ status: "refused", reason: "That rule isn't broken now." });
      const refused = await propose(proposes(draft));
      await handleCallback(tap(refused.save));
      await settle();
      expect(record).toHaveBeenCalledTimes(1);
    });

    it("notes nothing for a change that failed, a Cancel, or a tap by a member", async () => {
      const rule = stableRuleAction();
      await database.rules.add(treasuryId, [{ text: rule.text, check: rule.check, addedBy: "you" }]);
      const failed = await propose(proposes(rule));
      await handleCallback(tap(failed.save));
      await settle();
      const cancelled = await propose(proposes({ kind: "rename", label: "Nope" }));
      await handleCallback(tap(cancelled.cancel));
      const member = await propose(proposes({ kind: "rename", label: "Nope too" }));
      await handleCallback(tap(member.save, MEMBER));
      await settle();
      expect(record).not.toHaveBeenCalled();
    });

    it("a change is still Saved when the log itself fails", async () => {
      record.mockRejectedValue(new Error("db down"));
      const buttons = await propose(proposes({ kind: "rename", label: "Ops Squad" }));
      await handleCallback(tap(buttons.save));
      await settle();
      expect(api.edits[0].text).toContain("Saved by @maya");
    });
  });

  describe("bookkeeping after the change", () => {
    it("shows Saved even when recording the outcome fails: the change was made", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      vi.spyOn(database.telegram, "finishAction").mockRejectedValueOnce(new Error("connection reset"));
      await handleCallback(tap(buttons.save));
      await settle();
      expect(await rules()).toHaveLength(1);
      expect(api.edits.map((e) => e.text)).toEqual([kept(stableRuleAction(), `Saved by @maya\nAdded: "${stableRuleAction().text}"`)]);
    });
  });

  describe("one use", () => {
    it("two admins tapping Save together run it once", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      await Promise.all([handleCallback(tap(buttons.save, ADMIN)), handleCallback(tap(buttons.save, OTHER_ADMIN))]);
      await settle();
      expect(await rules()).toHaveLength(1);
      expect(api.edits).toHaveLength(1);
      expect(api.answers.map((a) => a.text).sort()).toEqual([HANDLED_LINE, "Saving…"]);
    });

    it("Save after Cancel, and Cancel after Save, do nothing", async () => {
      const first = await propose(proposes(stableRuleAction()));
      await handleCallback(tap(first.cancel));
      await handleCallback(tap(first.save, ADMIN, { id: "late-save" }));
      await settle();
      expect(await rules()).toEqual([]);

      const second = await propose(proposes({ kind: "rename", label: "Ops Squad" }));
      await handleCallback(tap(second.save));
      await settle();
      await handleCallback(tap(second.cancel, ADMIN, { id: "late-cancel" }));
      expect(api.edits.map((e) => e.text)).toEqual([kept(stableRuleAction(), "Cancelled by @maya"), kept(RENAME, 'Saved by @maya\nTreasury renamed to "Ops Squad"')]);
    });
  });

  describe("Cancel", () => {
    it("edits the message to Cancelled and changes nothing", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      await handleCallback(tap(buttons.cancel, OTHER_ADMIN));
      expect(api.edits).toEqual([{ chatId: CHAT, messageId: buttons.messageId, text: kept(stableRuleAction(), "Cancelled by Noor Ali") }]);
      expect(await rules()).toEqual([]);
      expect(await database.telegram.getAction(buttons.save.split(":")[1])).toMatchObject({ status: "cancelled" });
    });
  });

  describe("expiry", () => {
    it("a tap after 10 minutes edits the message to Expired and changes nothing", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      clock += ACTION_TTL_MS;
      await handleCallback(tap(buttons.save));
      await settle();
      expect(await rules()).toEqual([]);
      expect(api.edits).toEqual([{ chatId: CHAT, messageId: buttons.messageId, text: kept(stableRuleAction(), EXPIRED_TEXT) }]);
      expect(await database.telegram.getAction(buttons.save.split(":")[1])).toMatchObject({ status: "expired" });
    });

    it("a tap that raced a Save does not overwrite Saved with Expired", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      const id = buttons.save.split(":")[1];
      const stale = await database.telegram.getAction(id); // what a slow second tap read: still pending
      await handleCallback(tap(buttons.save));
      await settle();
      expect(api.edits.map((e) => e.text)).toEqual([kept(stableRuleAction(), `Saved by @maya\nAdded: "${stableRuleAction().text}"`)]);

      clock += ACTION_TTL_MS;
      vi.spyOn(database.telegram, "getAction").mockResolvedValueOnce(stale);
      await handleCallback(tap(buttons.cancel, OTHER_ADMIN, { id: "slow" }));
      await settle();
      expect(api.edits.map((e) => e.text)).toEqual([kept(stableRuleAction(), `Saved by @maya\nAdded: "${stableRuleAction().text}"`)]);
      expect(api.answers.at(-1)).toMatchObject({ text: HANDLED_LINE });
      expect(await database.telegram.getAction(id)).toMatchObject({ status: "saved" });
    });

    it("a tap one second before the end still works", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      clock += ACTION_TTL_MS - 1000;
      await handleCallback(tap(buttons.save));
      await settle();
      expect(await rules()).toHaveLength(1);
    });
  });

  describe("who may tap", () => {
    it("a member's tap does nothing and uses nothing up: an admin can still save", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      await handleCallback(tap(buttons.save, MEMBER));
      expect(api.answers.at(-1)).toMatchObject({ text: NOT_ADMIN_TAP_LINE, alert: true });
      expect(api.edits).toEqual([]);
      await handleCallback(tap(buttons.save, ADMIN, { id: "admin-tap" }));
      await settle();
      expect(await rules()).toHaveLength(1);
    });

    it("an admin who was demoted since asking can no longer tap (checked at the tap)", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      api.state.admins.delete(ADMIN.id);
      await handleCallback(tap(buttons.save, ADMIN));
      expect(api.answers.at(-1)).toMatchObject({ text: NOT_ADMIN_TAP_LINE });
      expect(await rules()).toEqual([]);
    });

    it("fails closed when Telegram can't say", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      api.state.adminCheckFails = true;
      await handleCallback(tap(buttons.save));
      expect(api.answers.at(-1)).toMatchObject({ text: ADMIN_CHECK_FAILED_LINE, alert: true });
      expect(await rules()).toEqual([]);
    });
  });

  describe("stale and foreign buttons", () => {
    it("ignores data that is not ours, an unknown action, and a button tapped in another group", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      await handleCallback(tap("something-else"));
      await handleCallback(tap("ta:3f2b8c1e-5d4a-4e6b-9c7d-0a1b2c3d4e5f:s", ADMIN, { id: "unknown" }));
      api.state.admins.add(MEMBER.id);
      await handleCallback(tap(buttons.save, MEMBER, { id: "elsewhere", chatId: -42 }));
      await settle();
      expect(api.answers.map((a) => a.text)).toEqual([undefined, STALE_BUTTON_LINE, STALE_BUTTON_LINE]);
      expect(await rules()).toEqual([]);
    });

    it("does not save when the treasury moved to another group since", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      await database.telegram.link({ treasuryId, chatId: -1009, chatTitle: "Elsewhere", now: new Date(T0 + 1000) });
      await handleCallback(tap(buttons.save));
      expect(api.answers.at(-1)).toMatchObject({ text: UNLINKED_TAP_LINE });
      expect(await rules()).toEqual([]);
    });

    it("still saves when another treasury was linked to the group since: any of the treasury's links counts", async () => {
      const buttons = await propose(proposes(stableRuleAction()));
      const other = await database.treasuries.watch({ address: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc", network: "devnet", kind: "wallet" });
      await database.telegram.link({ treasuryId: other.id, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0 + 1000) });
      await handleCallback(tap(buttons.save));
      await settle();
      expect(await rules()).toHaveLength(1);
      expect(await database.rules.listByTreasury(other.id)).toEqual([]);
    });
  });
});
