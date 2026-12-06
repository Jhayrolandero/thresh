import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createActionFinisher, createCallbackHandler, type SaveJob } from "@/features/telegram/application/handle-callback";
import { UNCONFIRMED_TEXT, failedText, proposalText } from "@/features/telegram/domain/pending-action";
import { ACTION_TTL_MS, callbackData } from "@/features/telegram/domain/pending-action";
import { telegramActions } from "@/features/treasury/data/db/schema";

import { ADMIN, HOOK_TIMEOUT_MS, T0, WALLET, fakeApi, stableRuleAction, tap, testDatabase } from "./fakes";

const CHAT = -1003141592653;

/** Save on the webhook: the tap is answered and claimed at once, the change is made by a workflow run (dispatchSave). */
describe("a tapped Save handed to a workflow run (real repositories, fake Telegram)", () => {
  const database = testDatabase();
  let treasuryId: string;
  let api: ReturnType<typeof fakeApi>;
  let dispatched: SaveJob[];
  let dispatchFails: boolean;
  const deps = () => ({ api, telegram: database.telegram, treasuries: database.treasuries, now: () => T0 });
  const execute = vi.fn(async () => ({ line: "Added: \"keep at least 30% in stablecoins\"", buttons: [] }));

  async function pending() {
    const action = await database.telegram.createAction({ treasuryId, chatId: CHAT, requestedBy: ADMIN.id, action: stableRuleAction(), expiresAt: new Date(T0 + ACTION_TTL_MS) });
    await database.telegram.setActionMessage(action.id, 900);
    return action;
  }

  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await database.reset();
    treasuryId = (await database.treasuries.watch({ address: WALLET, network: "devnet", kind: "wallet", label: "Studio treasury" })).id;
    await database.telegram.link({ treasuryId, chatId: CHAT, chatTitle: "Studio team", now: new Date(T0) });
    api = fakeApi();
    dispatched = [];
    dispatchFails = false;
    execute.mockClear();
  }, HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  const handler = () =>
    createCallbackHandler({
      ...deps(),
      execute,
      dispatchSave: async (job) => {
        if (dispatchFails) throw new Error("queue down");
        dispatched.push(job);
      },
    });

  it("claims the action, answers the tap, and hands the claimed action to the run without making the change", async () => {
    const action = await pending();
    await handler()(tap(callbackData(action.id, "save"), ADMIN, { updateId: 77 }));
    expect(dispatched).toEqual([{ actionId: action.id, callback: expect.objectContaining({ data: callbackData(action.id, "save"), updateId: 77 }) }]);
    expect(api.answers.at(-1)).toMatchObject({ text: "Saving…" });
    expect(execute).not.toHaveBeenCalled();
    expect((await database.telegram.getAction(action.id))?.status).toBe("running");
  });

  it("the run's step makes the change once; a second run for the same action does nothing", async () => {
    const action = await pending();
    await handler()(tap(callbackData(action.id, "save")));
    const finisher = createActionFinisher({ ...deps(), execute });
    await finisher.finishById(dispatched[0].actionId, dispatched[0].callback);
    await finisher.finishById(dispatched[0].actionId, dispatched[0].callback);
    expect(execute).toHaveBeenCalledOnce();
    expect((await database.telegram.getAction(action.id))?.status).toBe("saved");
    expect(api.edits.map((e) => e.text)).toEqual([`${proposalText(stableRuleAction())}\n\nSaved by @maya\nAdded: "keep at least 30% in stablecoins"`]);
  });

  it("a run that cannot be started marks the action failed and says so on its message", async () => {
    dispatchFails = true;
    const action = await pending();
    await handler()(tap(callbackData(action.id, "save")));
    expect((await database.telegram.getAction(action.id))?.status).toBe("failed");
    expect(api.edits).toEqual([{ chatId: CHAT, messageId: 900, text: `${proposalText(stableRuleAction())}\n\n${failedText("something went wrong. Nothing was changed.")}` }]);
  });

  it("a run that died mid-way: the action still running is marked failed and its message says the outcome is unconfirmed", async () => {
    const action = await pending();
    await handler()(tap(callbackData(action.id, "save")));
    const finisher = createActionFinisher({ ...deps(), execute });
    await finisher.unconfirmed(action.id, dispatched[0].callback);
    await finisher.unconfirmed(action.id, dispatched[0].callback);
    expect((await database.telegram.getAction(action.id))?.status).toBe("failed");
    expect(api.edits).toEqual([{ chatId: CHAT, messageId: 900, text: `${proposalText(stableRuleAction())}\n\n${UNCONFIRMED_TEXT}` }]);
  });

  it("an action the run had already finished is left alone by the unconfirmed step", async () => {
    const action = await pending();
    await handler()(tap(callbackData(action.id, "save")));
    const finisher = createActionFinisher({ ...deps(), execute });
    await finisher.finishById(action.id, dispatched[0].callback);
    await finisher.unconfirmed(action.id, dispatched[0].callback);
    expect((await database.telegram.getAction(action.id))?.status).toBe("saved");
    expect(api.edits.map((e) => e.text).join("\n")).not.toContain(UNCONFIRMED_TEXT);
  });
});

describe("TelegramRepository.createActionOnce (a retried delivery step)", () => {
  const database = testDatabase();
  beforeAll(() => database.migrate(), HOOK_TIMEOUT_MS);
  afterAll(() => database.close(), HOOK_TIMEOUT_MS);

  it("stores one row per request key and returns it again, with the message id once set", async () => {
    await database.reset();
    const treasuryId = (await database.treasuries.watch({ address: WALLET, network: "devnet", kind: "wallet" })).id;
    const input = { treasuryId, chatId: CHAT, requestedBy: ADMIN.id, action: stableRuleAction(), expiresAt: new Date(T0 + ACTION_TTL_MS), requestKey: "step_01:0" };
    const first = await database.telegram.createActionOnce(input);
    expect(first.messageId).toBeNull();
    await database.telegram.setActionMessage(first.id, 901);
    const again = await database.telegram.createActionOnce(input);
    expect(again).toMatchObject({ id: first.id, messageId: 901 });
    const other = await database.telegram.createActionOnce({ ...input, requestKey: "step_01:1" });
    expect(other.id).not.toBe(first.id);
    expect(await database.db.select().from(telegramActions)).toHaveLength(2);
  });
});
