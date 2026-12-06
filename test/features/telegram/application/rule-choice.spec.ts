import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { RuleChoice } from "@/features/agent/domain/proposed-action";
import type { AskThresh, GroupAnswer } from "@/features/telegram/application/ask-thresh";
import { executeAction } from "@/features/telegram/application/execute-action";
import { MAINNET_ONLY_LINE } from "@/features/vote-drafts/domain/vote-suggestion";
import { createCallbackHandler } from "@/features/telegram/application/handle-callback";
import { createMessageHandler } from "@/features/telegram/application/handle-message";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import { NOT_ADMIN_LINE, STALE_BUTTON_LINE, UNLINKED_TAP_LINE } from "@/features/telegram/domain/copy";
import { ACTION_TTL_MS, PROPOSAL_FOOTER, parseCallbackData, proposalText } from "@/features/telegram/domain/pending-action";
import { pickAllData, pickRuleData } from "@/features/telegram/domain/rule-choice";
import { CHOICE_TTL_MS, pickData } from "@/features/telegram/domain/treasury-choice";

import { telegramChoices } from "@/features/treasury/data/db/schema";
import type { AnswerProgress } from "@/features/telegram/application/answer-progress";

import { ADMIN, BOT, HOOK_TIMEOUT_MS, MEMBER, OTHER_ADMIN, T0, WALLET, fakeApi, mention, tap, testDatabase } from "./fakes";

const CHAT = -1003141592653;
const OTHER_CHAT = -1004000000000;
const SOL = { id: "11111111-1111-4111-8111-111111111111", text: "Keep SOL under 40%" };
const COIN = { id: "22222222-2222-4222-8222-222222222222", text: "Keep any single coin under 25% of the treasury" };
const STABLE = { id: "33333333-3333-4333-8333-333333333333", text: "Keep at least 30% in stablecoins" };

const offer = (action: RuleChoice["action"], rules = [SOL, COIN]): GroupAnswer => ({
  // What the model wrote: never sent when buttons are.
  text: "I'll draft one vote for both and an admin can Save each.",
  actions: [],
  notes: [],
  changeRequested: true,
  ruleChoice: { action, network: "devnet", rules },
});

describe("a \"Which rule?\" picker (real repositories, fake Telegram and fake Thresh)", () => {
  const database = testDatabase();
  let clock = T0;
  let api: ReturnType<typeof fakeApi>;
  let ask: ReturnType<typeof vi.fn<AskThresh>>;
  let work: Promise<void>[];
  let handle: ReturnType<typeof createMessageHandler>;
  let handleCallback: ReturnType<typeof createCallbackHandler>;
  let treasuryId: string;
  /** Whether this server has no proposer key for the network (the picker's vote refusal). */
  let keyless = false;

  const settle = () => Promise.all(work.splice(0));
  /** The member asks; Thresh finds several rules that fit and the picker is posted. */
  const asked = async (answer: GroupAnswer, from = ADMIN) => {
    ask.mockResolvedValueOnce({ ...answer, treasuryId });
    await handle(mention("draft a vote for the broken rule", { from }));
    await settle();
    return api.choices[0];
  };
  const proposals = () => api.buttons.map((b) => b.text);

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await database.reset();
    treasuryId = (await database.treasuries.watch({ address: WALLET, network: "devnet", kind: "wallet", label: "Studio" })).id;
    await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    clock = T0;
    keyless = false;
    api = fakeApi();
    ask = vi.fn<AskThresh>();
    work = [];
    handle = createMessageHandler({
      bot: BOT,
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      ask,
      limiter: createChatLimiter({ now: () => clock }),
      now: () => clock,
      background: (w) => work.push(w),
    });
    const executeDeps = { manage: { treasuries: database.treasuries, rules: database.rules }, treasuries: database.treasuries, draftVote: vi.fn(), record: vi.fn() };
    handleCallback = createCallbackHandler({
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      execute: (target, action, by) => executeAction(executeDeps as never, target, action, by),
      resume: handle.resume,
      voteRefusal: () => (keyless ? MAINNET_ONLY_LINE : null),
      now: () => clock,
      background: (w) => work.push(w),
    });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  describe("posting it", () => {
    it("an ambiguous vote: one button per rule plus Both, the plain-text question, and none of the model's words", async () => {
      const picker = await asked(offer("vote"));
      expect(picker).toMatchObject({ chatId: CHAT, text: `2 rules are broken. Which one should the vote fix?\n\n1. ${SOL.text}\n2. ${COIN.text}`, replyToMessageId: 42 });
      expect(picker.choices.map((c) => c.label)).toEqual(["1", "2", "Both"]);
      for (const c of picker.choices) expect(Buffer.byteLength(c.data)).toBeLessThanOrEqual(64);
      // The model's "I'll draft one vote for both" is not said, and nothing is proposed before a tap.
      expect(api.sent).toEqual([]);
      expect(api.buttons).toEqual([]);
    });

    it("three rules: the last button reads All 3", async () => {
      const picker = await asked(offer("vote", [SOL, COIN, STABLE]));
      expect(picker.text.startsWith("3 rules are broken. Which one should the vote fix?\n\n1. ")).toBe(true);
      expect(picker.choices.at(-1)?.label).toBe("All 3");
    });

    it("pause, resume and delete: \"Which rule should I ...?\" and no All button", async () => {
      for (const action of ["pause", "resume", "delete"] as const) {
        api.choices.length = 0;
        const picker = await asked(offer(action, [SOL, COIN, STABLE]));
        expect(picker.text).toBe(`Which rule should I ${action}?\n\n1. ${SOL.text}\n2. ${COIN.text}\n3. ${STABLE.text}`);
        expect(picker.choices.map((c) => c.data)).toEqual([0, 1, 2].map((i) => expect.stringMatching(new RegExp(`^rc:.{36}:${i}$`))));
        clock += 1000;
      }
    });

    it("only an admin may ask: a member gets the usual refusal and no picker", async () => {
      await asked(offer("vote"), MEMBER);
      expect(api.choices).toEqual([]);
      expect(api.sent.map((m) => m.text)).toEqual([NOT_ADMIN_LINE]);
    });

    it("keeps the proposals the same answer made, and the picker comes after them", async () => {
      const rename = { kind: "rename", label: "Ops Squad" } as const;
      const picker = await asked({ ...offer("pause"), actions: [rename] });
      expect(api.buttons.map((b) => b.text)).toEqual([`${proposalText(rename)}\n\n${PROPOSAL_FOOTER}`]);
      expect(picker.text).toBe(`Which rule should I pause?\n\n1. ${SOL.text}\n2. ${COIN.text}`);
    });
  });

  describe("drafting refused (not mainnet)", () => {
    it("a stale vote picker tap gets the mainnet-only sentence, and nothing is posted", async () => {
      const picker = await asked(offer("vote"));
      keyless = true;
      const sent = api.sent.length;
      await handleCallback(tap(picker.choices[0].data, MEMBER, { messageId: picker.messageId }));
      await settle();
      expect(api.answers.at(-1)).toMatchObject({ text: MAINNET_ONLY_LINE, alert: true });
      expect(api.sent.length).toBe(sent);
      expect(api.edits).toEqual([]);
    });

    it("a pause picker still works when drafting is refused", async () => {
      const picker = await asked(offer("pause"));
      keyless = true;
      await handleCallback(tap(picker.choices[0].data, MEMBER, { messageId: picker.messageId }));
      await settle();
      expect(api.edits).toEqual([{ chatId: CHAT, messageId: picker.messageId, text: `Which rule should I pause?\n\n1. ${SOL.text}\n2. ${COIN.text}\n\nPausing: 1. ${SOL.text}` }]);
    });
  });

  describe("tapping it", () => {
    it("one rule: the picker becomes \"Drafting a vote for: <rule>\" with no buttons, and one proposal with Save and Cancel follows", async () => {
      const picker = await asked(offer("vote"));
      await handleCallback(tap(picker.choices[1].data, MEMBER, { messageId: picker.messageId }));
      await settle();

      expect(api.edits).toEqual([{ chatId: CHAT, messageId: picker.messageId, text: `2 rules are broken. Which one should the vote fix?\n\n1. ${SOL.text}\n2. ${COIN.text}\n\nDrafting a vote for: 2. ${COIN.text}` }]);
      const action = { kind: "draft_vote", ruleId: COIN.id, ruleText: COIN.text, network: "devnet" } as const;
      expect(proposals()).toEqual([`${proposalText(action)}\n\n${PROPOSAL_FOOTER}`]);
      expect(api.buttons[0]).toMatchObject({ chatId: CHAT, replyToMessageId: 42 });
      const stored = await database.telegram.getAction(parseCallbackData(api.buttons[0].save)?.id ?? "");
      // The proposal belongs to the admin who asked, not to whoever tapped; Save is still an admin's.
      expect(stored).toMatchObject({ treasuryId, chatId: CHAT, requestedBy: ADMIN.id, status: "pending", action });
      expect(api.answers.at(-1)).toMatchObject({ text: undefined });
      // The model is not asked again.
      expect(ask).toHaveBeenCalledOnce();
    });

    it("Both: two proposals from the one tap, one per rule, each with its own Save", async () => {
      const picker = await asked(offer("vote"));
      await handleCallback(tap(pickAllData(picker.choices[0].data.split(":")[1]), OTHER_ADMIN, { messageId: picker.messageId }));
      await settle();

      expect(api.edits).toEqual([{ chatId: CHAT, messageId: picker.messageId, text: `2 rules are broken. Which one should the vote fix?\n\n1. ${SOL.text}\n2. ${COIN.text}\n\nDrafting votes for: 1. ${SOL.text}; 2. ${COIN.text}` }]);
      expect(api.buttons).toHaveLength(2);
      const saved = await Promise.all(api.buttons.map((b) => database.telegram.getAction(parseCallbackData(b.save)?.id ?? "")));
      expect(saved.map((a) => a?.action)).toEqual([
        { kind: "draft_vote", ruleId: SOL.id, ruleText: SOL.text, network: "devnet" },
        { kind: "draft_vote", ruleId: COIN.id, ruleText: COIN.text, network: "devnet" },
      ]);
      expect(new Set(api.buttons.map((b) => b.save)).size).toBe(2);
    });

    it("All 3 drafts three", async () => {
      const picker = await asked(offer("vote", [SOL, COIN, STABLE]));
      await handleCallback(tap(picker.choices[3].data, ADMIN, { messageId: picker.messageId }));
      await settle();
      expect(api.buttons).toHaveLength(3);
    });

    it("pause: \"Pausing: <rule>\", then a pause proposal; nothing changes before an admin's Save", async () => {
      await database.rules.add(treasuryId, [{ text: "keep at least 30% in stablecoins", check: { version: 1, mode: "all", terms: [{ type: "metric", signal: "stable_share", op: ">=", threshold: 30 }] } as never, addedBy: "you" }]);
      const picker = await asked(offer("pause", [SOL, COIN]));
      await handleCallback(tap(picker.choices[0].data, MEMBER, { messageId: picker.messageId }));
      await settle();
      expect(api.edits[0].text).toBe(`Which rule should I pause?\n\n1. ${SOL.text}\n2. ${COIN.text}\n\nPausing: 1. ${SOL.text}`);
      expect(proposals()[0]).toBe(`${proposalText({ kind: "set_rule_enabled", ruleId: SOL.id, ruleText: SOL.text, enabled: false })}\n\n${PROPOSAL_FOOTER}`);
      expect((await database.rules.listByTreasury(treasuryId))[0].enabled).toBe(true);
    });

    it("a group that follows several treasuries names the treasury on the picker's result and on the proposal", async () => {
      const second = (await database.treasuries.watch({ address: "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc", network: "devnet", kind: "wallet", label: "Ops" })).id;
      await database.telegram.link({ treasuryId: second, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0 + 1000) });
      const picker = await asked(offer("vote"));
      expect(picker.text).toBe(`[Studio]\n2 rules are broken. Which one should the vote fix?\n\n1. ${SOL.text}\n2. ${COIN.text}`);
      await handleCallback(tap(picker.choices[0].data, ADMIN, { messageId: picker.messageId }));
      await settle();
      expect(api.edits[0].text).toBe(`[Studio]\n2 rules are broken. Which one should the vote fix?\n\n1. ${SOL.text}\n2. ${COIN.text}\n\nDrafting a vote for: 1. ${SOL.text}`);
      expect(api.buttons[0].text.startsWith("[Studio]\n")).toBe(true);
    });
  });

  describe("a button that is no longer available", () => {
    it("a second tap after one was used says so, and drafts nothing more", async () => {
      const picker = await asked(offer("vote"));
      await handleCallback(tap(picker.choices[0].data, ADMIN, { messageId: picker.messageId }));
      await handleCallback(tap(picker.choices[1].data, MEMBER, { id: "second", messageId: picker.messageId }));
      await settle();
      expect(api.answers.at(-1)).toMatchObject({ text: STALE_BUTTON_LINE, alert: true });
      expect(api.buttons).toHaveLength(1);
    });

    it("Both after a single pick, and two fast taps together, give one set of proposals", async () => {
      const picker = await asked(offer("vote"));
      const id = picker.choices[0].data.split(":")[1];
      await Promise.all([handleCallback(tap(pickAllData(id), ADMIN)), handleCallback(tap(pickRuleData(id, 0), MEMBER, { id: "fast" }))]);
      await settle();
      expect([1, 2]).toContain(api.buttons.length);
      expect(api.answers.map((a) => a.text)).toContain(STALE_BUTTON_LINE);
      const before = api.buttons.length;
      await handleCallback(tap(pickAllData(id), ADMIN, { id: "late" }));
      expect(api.buttons).toHaveLength(before);
    });

    it("a tap after the buttons ran out (10 minutes, the same as the treasury question) says so", async () => {
      const picker = await asked(offer("vote"));
      clock += CHOICE_TTL_MS;
      await handleCallback(tap(picker.choices[0].data, ADMIN, { messageId: picker.messageId }));
      expect(api.answers.at(-1)).toMatchObject({ text: STALE_BUTTON_LINE, alert: true });
      expect(api.buttons).toEqual([]);
      expect(api.edits).toEqual([]);
    });

    it("a tap one second before the end still works", async () => {
      const picker = await asked(offer("vote"));
      clock += CHOICE_TTL_MS - 1000;
      await handleCallback(tap(picker.choices[0].data, ADMIN, { messageId: picker.messageId }));
      expect(api.buttons).toHaveLength(1);
    });

    it("another group's tap, an unknown id, a position that is not there, and Both on a pause do nothing", async () => {
      const picker = await asked(offer("pause"));
      const id = picker.choices[0].data.split(":")[1];
      await handleCallback(tap(picker.choices[0].data, ADMIN, { chatId: OTHER_CHAT, id: "elsewhere" }));
      await handleCallback(tap(pickRuleData("00000000-0000-4000-8000-000000000000", 0), ADMIN, { id: "unknown" }));
      await handleCallback(tap(pickRuleData(id, 5), ADMIN, { id: "no-such-position" }));
      await handleCallback(tap(pickAllData(id), ADMIN, { id: "all-on-a-pause" }));
      expect(api.answers.filter((a) => a.text === STALE_BUTTON_LINE)).toHaveLength(4);
      expect(api.buttons).toEqual([]);
      // None of those used it up.
      await handleCallback(tap(picker.choices[0].data, ADMIN, { id: "real" }));
      expect(api.buttons).toHaveLength(1);
    });

    it("a treasury button's data on a rule question (and the reverse) does nothing", async () => {
      const picker = await asked(offer("vote"));
      const id = picker.choices[0].data.split(":")[1];
      await handleCallback(tap(pickData(id, 0), ADMIN, { id: "wrong-kind" }));
      expect(api.buttons).toEqual([]);
      expect(api.edits).toEqual([]);
    });

    it("a group that dropped the treasury since cannot continue it", async () => {
      const picker = await asked(offer("vote"));
      await database.telegram.unlink(treasuryId);
      await handleCallback(tap(picker.choices[0].data, ADMIN));
      expect(api.answers.at(-1)).toMatchObject({ text: UNLINKED_TAP_LINE, alert: true });
      expect(api.buttons).toEqual([]);
    });

    it("a rule picker's proposal still expires like any other (ten minutes after the tap)", async () => {
      const picker = await asked(offer("vote"));
      await handleCallback(tap(picker.choices[0].data, ADMIN));
      const stored = await database.telegram.getAction(parseCallbackData(api.buttons[0].save)?.id ?? "");
      expect(stored?.expiresAt.getTime()).toBe(clock + ACTION_TTL_MS);
    });
  });

  it("a proposal that cannot be sent after the tap tells the group to ask again", async () => {
    const picker = await asked(offer("vote"));
    vi.spyOn(api, "sendWithButtons").mockRejectedValueOnce(new Error("Telegram is down"));
    await handleCallback(tap(picker.choices[0].data, ADMIN, { messageId: picker.messageId }));
    expect(api.sent.at(-1)).toMatchObject({ chatId: CHAT, replyToMessageId: 42, text: "Thresh hit an error. Try again in a moment." });
  });
  describe("a retried delivery step (the buttons went out, then the step failed)", () => {
    const job = { key: "k", chatId: CHAT, messageId: 42, text: "draft a vote for the broken rule", from: { id: ADMIN.id, name: ADMIN.name } };
    /** Marking the answer delivered fails once, after the buttons were sent: Workflow runs the step again with the same request key. */
    const retrying = () => {
      const markDelivered = vi.fn().mockRejectedValueOnce(new Error("database blip")).mockResolvedValue(undefined);
      const progress = { dismiss: async () => {}, markDelivered } as unknown as AnswerProgress;
      const { answerer } = createMessageHandler({
        bot: BOT,
        api,
        telegram: database.telegram,
        treasuries: database.treasuries,
        ask,
        limiter: createChatLimiter({ now: () => clock }),
        now: () => clock,
        progress,
        background: (w) => work.push(w),
      });
      return answerer;
    };
    const rows = () => database.db.select().from(telegramChoices);
    beforeEach(async () => {
      await database.db.delete(telegramChoices);
    });

    it("a Which rule? question is stored once and its buttons sent once, so one request gives one set of proposals", async () => {
      const answerer = retrying();
      const thought = { kind: "answer" as const, answer: { ...offer("vote"), treasuryId } };
      await expect(answerer.deliver(job, thought, { requestKey: "step_01" })).rejects.toThrow("database blip");
      await answerer.deliver(job, thought, { requestKey: "step_01" });

      expect(await rows()).toHaveLength(1);
      expect(api.choices).toHaveLength(1);
      expect((await rows())[0].pickerMessageId).toBe(api.choices[0].messageId);

      await handleCallback(tap(api.choices[0].choices[2].data, ADMIN, { messageId: api.choices[0].messageId }));
      await handleCallback(tap(api.choices[0].choices[0].data, MEMBER, { id: "again", messageId: api.choices[0].messageId }));
      expect(api.buttons).toHaveLength(2);
    });

    it("another request key is another question", async () => {
      const answerer = retrying();
      const thought = { kind: "answer" as const, answer: { ...offer("vote"), treasuryId } };
      await answerer.deliver(job, thought, { requestKey: "step_01" }).catch(() => {});
      await answerer.deliver(job, thought, { requestKey: "step_02" });
      expect(await rows()).toHaveLength(2);
    });

    it("if the message id was never recorded, the one stored question is still claimed once", async () => {
      const answerer = retrying();
      vi.spyOn(database.telegram, "setChoiceMessage").mockRejectedValueOnce(new Error("database blip"));
      const thought = { kind: "answer" as const, answer: { ...offer("vote"), treasuryId } };
      // The first attempt fails recording the message id; the second sends again, then fails marking delivered; the third is clean.
      await expect(answerer.deliver(job, thought, { requestKey: "step_01" })).rejects.toThrow("database blip");
      await expect(answerer.deliver(job, thought, { requestKey: "step_01" })).rejects.toThrow("database blip");
      await answerer.deliver(job, thought, { requestKey: "step_01" });
      expect(await rows()).toHaveLength(1);
      // A second message with the same buttons can exist, but they share the one question: the first tap wins.
      expect(api.choices).toHaveLength(2);
      expect(api.choices[1].choices.map((c) => c.data)).toEqual(api.choices[0].choices.map((c) => c.data));
      await handleCallback(tap(api.choices[0].choices[2].data, ADMIN));
      await handleCallback(tap(api.choices[1].choices[2].data, ADMIN, { id: "other-copy" }));
      expect(api.buttons).toHaveLength(2);
    });

    it("the Which treasury? question is stored once and sent once too", async () => {
      const answerer = retrying();
      const thought = { kind: "choose" as const, ids: [treasuryId] };
      await expect(answerer.deliver(job, thought, { requestKey: "step_01" })).rejects.toThrow("database blip");
      await answerer.deliver(job, thought, { requestKey: "step_01" });
      expect(await rows()).toHaveLength(1);
      expect(api.choices).toHaveLength(1);
    });

    it("without a request key (the polling bot) every delivery is its own question, as before", async () => {
      const answerer = retrying();
      const thought = { kind: "choose" as const, ids: [treasuryId] };
      await answerer.deliver(job, thought).catch(() => {});
      await answerer.deliver(job, thought);
      expect(await rows()).toHaveLength(2);
    });
  });
});
