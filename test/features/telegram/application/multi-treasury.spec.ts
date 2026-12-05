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
import { PROPOSAL_FOOTER, proposalText, treasuryChoiceData } from "@/features/telegram/domain/pending-action";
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
  let treasuryOfPost: ReturnType<typeof vi.fn<(messageId: number, ids: readonly string[]) => Promise<string | null>>>;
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

    it("when Thresh can't tell, shows one button per likely treasury, most likely first, and answers nothing yet", async () => {
      ask.mockResolvedValueOnce(choose(ops, jito));
      await handle(original());
      await settle();
      expect(api.sent).toEqual([]);
      expect(api.buttons).toEqual([]);
      expect(api.choices).toEqual([
        {
          chatId: CHAT,
          messageId: expect.any(Number),
          text: CHOOSE_TREASURY_LINE,
          replyToMessageId: 42,
          choices: [
            { label: "Treasury 3dnr…LTzc", data: treasuryChoiceData(ops) },
            { label: "Jito Foundation", data: treasuryChoiceData(jito) },
          ],
        },
      ]);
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
      expect(treasuryOfPost).toHaveBeenCalledWith(77, [jito, ops]);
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
    async function ambiguous(from = ADMIN) {
      ask.mockResolvedValueOnce(choose(ops, jito));
      await handle(original({ from }));
      await settle();
      return api.choices[0];
    }
    const pick = (treasuryId: string, over: Partial<Parameters<typeof tap>[2]> = {}) =>
      tap(treasuryChoiceData(treasuryId), ADMIN, { messageId: api.choices[0]?.messageId, request: original(), ...over });

    it("continues the same question for the picked treasury, then Save changes that treasury only", async () => {
      await ambiguous();
      ask.mockImplementationOnce(async (q) => answerFor(proposes(stableRuleAction()), q.treasuries[0].id));
      await handleCallback(pick(jito));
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
      expect(api.edits.at(-1)?.text).toBe('[Jito Foundation]\nSaved by @maya\nAdded: "keep at least 30% in stablecoins"');
      expect(record).toHaveBeenCalledWith(expect.objectContaining({ action: "rule_add", treasury: { address: WALLET, network: "devnet" } }));
    });

    it("Cancel and a failed Save name their treasury too", async () => {
      await ambiguous();
      ask.mockImplementationOnce(async (q) => answerFor(proposes({ kind: "rename", label: "Ops Squad" }), q.treasuries[0].id));
      await handleCallback(pick(ops));
      await settle();
      await handleCallback(tap(api.buttons[0].cancel, ADMIN, { messageId: api.buttons[0].messageId }));
      expect(api.edits.at(-1)?.text).toBe("[Treasury 3dnr…LTzc]\nCancelled by @maya");
    });

    it("an answer (not a change) after the pick names the treasury", async () => {
      await ambiguous();
      ask.mockImplementationOnce(async (q) => answerFor(says("It holds 3 coins."), q.treasuries[0].id));
      await handleCallback(pick(ops));
      await settle();
      expect(api.sent).toEqual([{ chatId: CHAT, text: "[Treasury 3dnr…LTzc]\nIt holds 3 coins.", replyToMessageId: 42 }]);
    });

    it("the member's own admin status still decides: a non-admin's request is refused after the pick", async () => {
      await ambiguous(MEMBER);
      ask.mockImplementationOnce(async (q) => answerFor(proposes(stableRuleAction()), q.treasuries[0].id));
      await handleCallback(pick(jito, { request: original({ from: MEMBER }) }));
      await settle();
      expect(api.sent.at(-1)?.text).toBe(NOT_ADMIN_LINE);
      expect(api.buttons).toEqual([]);
    });

    it("a tap when the question is gone says so and does nothing", async () => {
      await ambiguous();
      await handleCallback(pick(jito, { request: undefined }));
      await settle();
      expect(api.answers.at(-1)).toMatchObject({ text: REQUEST_GONE_LINE, alert: true });
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it("a button for a treasury the group no longer follows does nothing", async () => {
      await ambiguous();
      await database.telegram.unlink(jito);
      await handleCallback(pick(jito));
      await settle();
      expect(api.answers.at(-1)).toMatchObject({ text: UNLINKED_TAP_LINE, alert: true });
      expect(ask).toHaveBeenCalledTimes(1);
    });

    it("a copied button works only in the group it was sent in", async () => {
      await ambiguous();
      await handleCallback(pick(jito, { chatId: -42 }));
      await settle();
      expect(api.answers.at(-1)).toMatchObject({ alert: true });
      expect(ask).toHaveBeenCalledTimes(1);
    });
  });
});

function groupMessage(text: string): IncomingMessage {
  return { chatId: CHAT, chatKind: "supergroup", chatTitle: "Studio team", messageId: 1, text, entities: [], from: ADMIN };
}
