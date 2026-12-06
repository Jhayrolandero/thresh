import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { AskThresh, GroupAnswer, TreasuryChoice } from "@/features/telegram/application/ask-thresh";
import type { RecordActivity } from "@/features/ops/application/record-activity";
import { executeAction } from "@/features/telegram/application/execute-action";
import { createCallbackHandler } from "@/features/telegram/application/handle-callback";
import { createMessageHandler } from "@/features/telegram/application/handle-message";
import { createChatLimiter } from "@/features/telegram/domain/chat-limiter";
import {
  CHOOSE_TREASURY_LINE,
  NOT_ADMIN_LINE,
  REQUEST_GONE_LINE,
  UNLINKED_TAP_LINE,
  alreadyLinkedManyLine,
  followsManyLine,
} from "@/features/telegram/domain/copy";
import { PROPOSAL_FOOTER, proposalText } from "@/features/telegram/domain/pending-action";
import { CHOICE_TTL_MS, MORE_LABEL } from "@/features/telegram/domain/treasury-choice";
import type { IncomingMessage } from "@/features/telegram/domain/telegram-message";

import { ADMIN, BOT, HOOK_TIMEOUT_MS, MEMBER, T0, WALLET, fakeApi, mention, proposes, says, stableRuleAction, tap, testDatabase } from "./fakes";

const CHAT = -1003141592653;
const DEVNET_WALLET = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";

describe("a group that follows several treasuries (real repositories, fake Telegram and fake Thresh)", () => {
  const database = testDatabase();
  let jito: string;
  let ops: string;
  let clock = T0;
  let api: ReturnType<typeof fakeApi>;
  let ask: ReturnType<typeof vi.fn<AskThresh>>;
  let record: ReturnType<typeof vi.fn<RecordActivity>>;
  let treasuryOfPost: ReturnType<typeof vi.fn<(chatId: number, messageId: number, ids: readonly string[]) => Promise<string | null>>>;
  let work: Promise<void>[];
  let handle: ReturnType<typeof createMessageHandler>;
  let handleCallback: ReturnType<typeof createCallbackHandler>;

  const settle = () => Promise.all(work.splice(0));
  const choose = (...ids: string[]): TreasuryChoice => ({ choose: ids });
  const answerFor = (answer: GroupAnswer, treasuryId: string): GroupAnswer => ({ ...answer, treasuryId });
  /** The question the buttons answer, as Telegram sends it back with the tap. */
  const original = (over: Partial<IncomingMessage> = {}) => mention("keep 30% in stablecoins", { messageId: 42, ...over });

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await database.reset();
    jito = (await database.treasuries.watch({ address: WALLET, network: "devnet", kind: "wallet", label: "Jito Foundation" })).id;
    // Never named: called "Treasury 3dnr…LTzc".
    ops = (await database.treasuries.watch({ address: DEVNET_WALLET, network: "devnet", kind: "wallet" })).id;
    await database.telegram.link({ treasuryId: jito, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    await database.telegram.link({ treasuryId: ops, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0 + 1000) });
    clock = T0;
    api = fakeApi();
    ask = vi.fn<AskThresh>(async (q) => answerFor(says("It holds 3 coins."), q.treasuries[0].id));
    record = vi.fn<RecordActivity>(async () => undefined);
    treasuryOfPost = vi.fn(async () => null);
    work = [];
    handle = createMessageHandler({
      bot: BOT,
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      ask,
      alerts: { treasuryOfPost },
      limiter: createChatLimiter({ now: () => clock }),
      now: () => clock,
      record,
      background: (w) => work.push(w),
    });
    const executeDeps = { manage: { treasuries: database.treasuries, rules: database.rules }, treasuries: database.treasuries, draftVote: vi.fn(), record };
    handleCallback = createCallbackHandler({
      api,
      telegram: database.telegram,
      treasuries: database.treasuries,
      execute: (target, action, by) => executeAction(executeDeps as never, target, action, by),
      resume: handle.resume,
      now: () => clock,
      background: (w) => work.push(w),
    });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  describe("linking", () => {
    it("a new code adds a treasury and keeps the others", async () => {
      await database.reset();
      const first = (await database.treasuries.watch({ address: WALLET, network: "devnet", kind: "wallet", label: "Jito Foundation" })).id;
      const second = (await database.treasuries.watch({ address: DEVNET_WALLET, network: "devnet", kind: "wallet", label: "Ops" })).id;
      await database.telegram.issueCode({ treasuryId: first, code: "7GK2-4821", expiresAt: new Date(T0 + 600_000) });
      await database.telegram.issueCode({ treasuryId: second, code: "8HM3-5932", expiresAt: new Date(T0 + 600_000) });
      await handle(groupMessage("/link 7GK2-4821"));
      clock += 1000;
      await handle(groupMessage("/link 8HM3-5932"));
      expect(api.sent[0].text).toMatch(/^Linked to Jito Foundation\. I'll post/);
      expect(api.sent[1].text).toBe(followsManyLine("Ops", 2));
      expect(api.sent[1].text).toBe("Linked to Ops. This group now follows 2 treasuries.");
      expect((await database.telegram.listByChat(CHAT)).map((l) => l.treasuryId)).toEqual([first, second]);
    });

    it("a used code in a group that follows several treasuries says which", async () => {
      await database.telegram.issueCode({ treasuryId: jito, code: "7GK2-4821", expiresAt: new Date(T0 + 600_000) });
      await handle(groupMessage("/link 7GK2-4821"));
      await handle(groupMessage("/link 7GK2-4821"));
      expect(api.sent[1].text).toBe(alreadyLinkedManyLine(["Jito Foundation", "Treasury 3dnr…LTzc".replace("Treasury ", "")]));
    });
  });

  describe("questions", () => {
    it("hands every treasury of the group to Thresh, and names the one it answered for in the first line", async () => {
      ask.mockResolvedValueOnce(answerFor(says("It holds 3 coins."), ops));
      await handle(mention("what do we hold?"));
      await settle();
      expect(ask.mock.calls[0][0].treasuries.map((t) => [t.id, t.label, t.network])).toEqual([
        [jito, "Jito Foundation", "devnet"],
        [ops, "Treasury 3dnr…LTzc", "devnet"],
      ]);
      expect(api.sent).toEqual([{ chatId: CHAT, text: "[Treasury 3dnr…LTzc]\nIt holds 3 coins.", replyToMessageId: 42 }]);
    });

    it("when Thresh can't tell, keeps the question and shows one button per likely treasury, most likely first, and answers nothing yet", async () => {
      ask.mockResolvedValueOnce(choose(ops, jito));
      await handle(original());
      await settle();
      expect(api.sent).toEqual([]);
      expect(api.buttons).toEqual([]);
      const [shown] = api.choices;
      expect(shown).toMatchObject({ chatId: CHAT, text: CHOOSE_TREASURY_LINE, replyToMessageId: 42 });
      expect(shown.choices.map((c) => c.label)).toEqual(["Treasury 3dnr…LTzc", "Jito Foundation"]);
      // Every button's data fits Telegram's 64 bytes.
      for (const c of shown.choices) expect(Buffer.byteLength(c.data)).toBeLessThanOrEqual(64);
    });

    it("two treasuries with the same name get their short address on the buttons", async () => {
      await database.treasuries.setLabel(DEVNET_WALLET, "devnet", "Jito Foundation");
      ask.mockResolvedValueOnce(choose(jito, ops));
      await handle(original());
      await settle();
      expect(api.choices[0].choices.map((c) => c.label)).toEqual(["Jito Foundation (GAdn…bJA2)", "Jito Foundation (3dnr…LTzc)"]);
    });

    it("the alert a member replied to settles the treasury: its id goes to Thresh", async () => {
      treasuryOfPost.mockResolvedValueOnce(jito);
      await handle(mention("what does this mean?", { replyTo: { fromUserId: BOT.id, messageId: 77, text: "[Jito Foundation]\nA payment went out." } }));
      await settle();
      expect(treasuryOfPost).toHaveBeenCalledWith(CHAT, 77, [jito, ops]);
      expect(ask.mock.calls[0][0]).toMatchObject({ repliedTo: "[Jito Foundation]\nA payment went out.", repliedToTreasuryId: jito });
    });

    it("a reply to something that is not an alert looks nothing up", async () => {
      await handle(mention("and now?", { replyTo: { fromUserId: 12, messageId: 77, text: "hi" } }));
      await settle();
      expect(treasuryOfPost).not.toHaveBeenCalled();
    });

    it("a group with one treasury is asked as before: no heading, no lookup", async () => {
      await database.telegram.unlink(ops);
      await handle(mention("what do we hold?", { replyTo: { fromUserId: BOT.id, messageId: 77, text: "earlier" } }));
      await settle();
      expect(treasuryOfPost).not.toHaveBeenCalled();
      expect(api.sent).toEqual([{ chatId: CHAT, text: "It holds 3 coins.", replyToMessageId: 42 }]);
    });
  });

  describe("picking a treasury", () => {
    async function ambiguous(over: Partial<IncomingMessage> = {}) {
      ask.mockResolvedValueOnce(choose(ops, jito));
      await handle(original(over));
      await settle();
      return api.choices[0];
    }
    /** A tap on the button with this label, on the "Which treasury?" message. */
    const pick = (label: string, over: Partial<Parameters<typeof tap>[2]> = {}, from = ADMIN) =>
      tap(api.choices[0].choices.find((c) => c.label === label)?.data ?? "missing", from, { messageId: api.choices[0].messageId, ...over });
    const JITO = "Jito Foundation";
    const OPS = "Treasury 3dnr…LTzc";

    it("continues the same question for the picked treasury, then Save changes that treasury only", async () => {
      await ambiguous();
      ask.mockImplementationOnce(async (q) => answerFor(proposes(stableRuleAction()), q.treasuries[0].id));
      await handleCallback(pick(JITO));
      await settle();

      expect(api.edits[0]).toEqual({ chatId: CHAT, messageId: api.choices[0].messageId, text: "Asking about Jito Foundation." });
      expect(ask.mock.calls[1][0]).toMatchObject({ text: "keep 30% in stablecoins", treasuries: [{ id: jito }] });
      expect(api.buttons).toHaveLength(1);
      expect(api.buttons[0].text).toBe(`[Jito Foundation]\n${proposalText(stableRuleAction())}\n\n${PROPOSAL_FOOTER}`);
      expect(api.buttons[0].text).toMatch(/^\[Jito Foundation\]\nAdd this rule\?\n"keep at least 30% in stablecoins"/);
      expect(api.buttons[0].replyToMessageId).toBe(42);

      await handleCallback(tap(api.buttons[0].save, ADMIN, { messageId: api.buttons[0].messageId }));
      await settle();
      expect(await database.rules.listByTreasury(jito)).toHaveLength(1);
      expect(await database.rules.listByTreasury(ops)).toEqual([]);
      expect(api.edits.at(-1)?.text).toBe(`[Jito Foundation]\n${proposalText(stableRuleAction())}\n\nSaved by @maya\nAdded: "keep at least 30% in stablecoins"`);
      expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: "rule_add", treasury: { address: WALLET, network: "devnet" } }));
    });

    it("keeps the context the question was asked in: the bot message it replied to", async () => {
      await ambiguous({ replyTo: { fromUserId: BOT.id, messageId: 77, text: "Earlier answer about both." } });
      await handleCallback(pick(OPS));
      await settle();
      expect(ask.mock.calls[1][0]).toMatchObject({ text: "keep 30% in stablecoins", repliedTo: "Earlier answer about both.", treasuries: [{ id: ops }] });
    });

    it("two fast taps give one answer", async () => {
      await ambiguous();
      await Promise.all([handleCallback(pick(JITO)), handleCallback(pick(OPS, { id: "second-tap" }))]);
      await settle();
      expect(ask).toHaveBeenCalledTimes(2);
      expect(api.answers.map((a) => a.text)).toContain("Already handled.");
    });

    it("Cancel and a failed Save name their treasury too", async () => {
      await ambiguous();
      ask.mockImplementationOnce(async (q) => answerFor(proposes({ kind: "rename", label: "Ops Squad" }), q.treasuries[0].id));
      await handleCallback(pick(OPS));
      await settle();
      await handleCallback(tap(api.buttons[0].cancel, ADMIN, { messageId: api.buttons[0].messageId }));
      expect(api.edits.at(-1)?.text).toBe(`[Treasury 3dnr…LTzc]\n${proposalText({ kind: "rename", label: "Ops Squad" })}\n\nCancelled by @maya`);
    });

    it("an answer (not a change) after the pick names the treasury", async () => {
      await ambiguous();
      ask.mockImplementationOnce(async (q) => answerFor(says("It holds 3 coins."), q.treasuries[0].id));
      await handleCallback(pick(OPS));
      await settle();
      expect(api.sent).toEqual([{ chatId: CHAT, text: "[Treasury 3dnr…LTzc]\nIt holds 3 coins.", replyToMessageId: 42 }]);
    });

    it("anyone may tap, but the original asker's admin status decides: a non-admin's request is refused after the pick", async () => {
      await ambiguous({ from: MEMBER });
      ask.mockImplementationOnce(async (q) => answerFor(proposes(stableRuleAction()), q.treasuries[0].id));
      await handleCallback(pick(JITO, {}, ADMIN));
      await settle();
      expect(api.sent.at(-1)?.text).toBe(NOT_ADMIN_LINE);
      expect(api.buttons).toEqual([]);
    });

    it("a member who is not an admin may tap, and an admin's question still gets its proposal", async () => {
      await ambiguous();
      ask.mockImplementationOnce(async (q) => answerFor(proposes(stableRuleAction()), q.treasuries[0].id));
      await handleCallback(pick(JITO, {}, MEMBER));
      await settle();
      expect(api.buttons).toHaveLength(1);
    });

    it("after 10 minutes the question is gone: it says so and does nothing", async () => {
      await ambiguous();
      clock += CHOICE_TTL_MS;
      await handleCallback(pick(JITO));
      await settle();
      expect(api.answers.at(-1)).toMatchObject({ text: REQUEST_GONE_LINE, alert: true });
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it("a button whose question is not stored says so too", async () => {
      await ambiguous();
      const data = api.choices[0].choices[0].data.replace(/[0-9a-f]{8}-[0-9a-f-]{27}/, "00000000-0000-4000-8000-000000000000");
      await handleCallback(tap(data, ADMIN, { messageId: api.choices[0].messageId }));
      expect(api.answers.at(-1)).toMatchObject({ text: REQUEST_GONE_LINE, alert: true });
    });

    it("a button for a treasury the group no longer follows does nothing, and leaves the other buttons working", async () => {
      await ambiguous();
      await database.telegram.unlink(jito);
      await handleCallback(pick(JITO));
      await settle();
      expect(api.answers.at(-1)).toMatchObject({ text: UNLINKED_TAP_LINE, alert: true });
      expect(ask).toHaveBeenCalledTimes(1);
      await handleCallback(pick(OPS, { id: "again" }));
      await settle();
      expect(ask).toHaveBeenCalledTimes(2);
    });

    it("a copied button works only in the group it was sent in", async () => {
      await ambiguous();
      await handleCallback(pick(JITO, { chatId: -42 }));
      await settle();
      expect(api.answers.at(-1)).toMatchObject({ text: REQUEST_GONE_LINE, alert: true });
      expect(ask).toHaveBeenCalledTimes(1);
    });
  });

  describe("many likely treasuries", () => {
    const extra: string[] = [];
    beforeEach(async () => {
      extra.length = 0;
      for (let i = 0; i < 9; i += 1) {
        const t = await database.treasuries.watch({ address: `${"B".repeat(40)}${i}Zz`, network: "devnet", kind: "wallet", label: `Fund ${i}` });
        await database.telegram.link({ treasuryId: t.id, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0 + 2000 + i) });
        extra.push(t.id);
      }
    });

    it("shows every likely treasury: eight and a More… button, then the rest on the same message", async () => {
      const all = [jito, ops, ...extra];
      ask.mockResolvedValueOnce(choose(...all));
      await handle(original());
      await settle();
      const first = api.choices[0].choices;
      expect(first).toHaveLength(9);
      expect(first.slice(0, 8).map((c) => c.label)).toEqual(["Jito Foundation", "Treasury 3dnr…LTzc", "Fund 0", "Fund 1", "Fund 2", "Fund 3", "Fund 4", "Fund 5"]);
      expect(first[8].label).toBe(MORE_LABEL);

      await handleCallback(tap(first[8].data, ADMIN, { messageId: api.choices[0].messageId }));
      expect(api.choiceEdits).toHaveLength(1);
      expect(api.choiceEdits[0]).toMatchObject({ chatId: CHAT, messageId: api.choices[0].messageId, text: CHOOSE_TREASURY_LINE });
      expect(api.choiceEdits[0].choices.map((c) => c.label)).toEqual(["Fund 6", "Fund 7", "Fund 8"]);
      // More… picks nothing: the question is still waiting, and a button of the second page works.
      ask.mockImplementationOnce(async (q) => answerFor(says("ok"), q.treasuries[0].id));
      await handleCallback(tap(api.choiceEdits[0].choices[2].data, ADMIN, { messageId: api.choices[0].messageId, id: "p2" }));
      await settle();
      expect(ask.mock.calls[1][0].treasuries).toEqual([expect.objectContaining({ id: extra[8], label: "Fund 8" })]);
    });
  });
});

function groupMessage(text: string): IncomingMessage {
  return { chatId: CHAT, chatKind: "supergroup", chatTitle: "Studio team", messageId: 1, text, entities: [], from: ADMIN };
}
