import { describe, expect, it, vi } from "vitest";

import {
  PROGRESS_EDIT_EVERY_MS,
  TYPING_EVERY_MS,
  createAnswerProgress,
  memoryProgressStore,
  stepProgressText,
  type ProgressApi,
} from "@/features/telegram/application/answer-progress";
import { PLACEHOLDER_DONE_LINE, PLACEHOLDER_LINE } from "@/features/telegram/domain/copy";

const TARGET = { chatId: -100, messageId: 7 };
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function setup(options: { deleteFails?: boolean; editFails?: boolean; sendFails?: boolean } = {}) {
  const log: string[] = [];
  let clock = 1_000;
  const api: ProgressApi = {
    sendPlaceholder: vi.fn(async (_c, text, replyTo) => {
      if (options.sendFails) throw new Error("no rights");
      log.push(`send:${text}:reply=${replyTo}`);
      return 55;
    }),
    editMessage: vi.fn(async (_c, id, text) => {
      if (options.editFails) throw new Error("gone");
      log.push(`edit:${id}:${text}`);
    }),
    deleteMessage: vi.fn(async (_c, id) => {
      if (options.deleteFails) throw new Error("too old");
      log.push(`delete:${id}`);
    }),
    sendTyping: vi.fn(async () => void log.push("typing")),
  };
  let tick: (() => void) | undefined;
  const stop = vi.fn();
  const progress = createAnswerProgress({
    api,
    now: () => clock,
    store: memoryProgressStore(),
    every: (fn, ms) => {
      expect(ms).toBe(TYPING_EVERY_MS);
      tick = fn;
      return stop;
    },
  });
  return { progress, api, log, advance: (ms: number) => void (clock += ms), tick: () => tick?.(), stop };
}

describe("answer progress", () => {
  it("posts one placeholder as a reply, and a second start posts nothing", async () => {
    const { progress, log } = setup();
    await progress.start(TARGET);
    await progress.start(TARGET);
    expect(log).toEqual([`send:${PLACEHOLDER_LINE}:reply=7`]);
  });

  it("edits to the current step, at most once per 1.5 s and only when the text changes", async () => {
    const { progress, log, advance } = setup();
    // show() returns at once and edits in the background: let each one land before the clock moves.
    const show = async (text: string) => {
      progress.show(TARGET, text);
      await flush();
    };
    await progress.start(TARGET);
    advance(PROGRESS_EDIT_EVERY_MS - 1);
    await show("Reading coin prices…"); // too soon
    advance(1);
    await show("Reading coin prices…");
    await show("Reading coin prices…"); // same text
    advance(100);
    await show("Reading the votes…"); // too soon after the edit
    advance(PROGRESS_EDIT_EVERY_MS);
    await show("Reading the votes…");
    expect(log.filter((l) => l.startsWith("edit"))).toEqual(["edit:55:Reading coin prices…", "edit:55:Reading the votes…"]);
  });

  it("uses the step labels the web chat shows", () => {
    expect(stepProgressText({ tool: "coin_market" })).toBe("Reading coin prices…");
  });

  it("deletes the placeholder, then sends the answer", async () => {
    const { progress, log } = setup();
    await progress.start(TARGET);
    await progress.deliver(TARGET, "It holds 2 coins.", async () => void log.push("answer"));
    expect(log.slice(1)).toEqual(["delete:55", "answer"]);
  });

  it("edits the placeholder into the answer when it cannot be deleted, and sends nothing more", async () => {
    const { progress, log } = setup({ deleteFails: true });
    await progress.start(TARGET);
    const send = vi.fn(async () => {});
    await progress.deliver(TARGET, "It holds 2 coins.", send);
    expect(log.slice(1)).toEqual(["edit:55:It holds 2 coins."]);
    expect(send).not.toHaveBeenCalled();
  });

  it("sends the answer anyway when the placeholder can be neither deleted nor edited", async () => {
    const { progress } = setup({ deleteFails: true, editFails: true });
    await progress.start(TARGET);
    const send = vi.fn(async () => {});
    await progress.deliver(TARGET, "text", send);
    expect(send).toHaveBeenCalledOnce();
  });

  it("delivers once: running it again deletes and sends nothing", async () => {
    const { progress, log } = setup();
    await progress.start(TARGET);
    const send = vi.fn(async () => {});
    await progress.deliver(TARGET, "a", send);
    await progress.deliver(TARGET, "a", send);
    expect(send).toHaveBeenCalledOnce();
    expect(log.filter((l) => l.startsWith("delete"))).toHaveLength(1);
  });

  it("can deliver again after a failed send (the error line), without deleting twice", async () => {
    const { progress, log } = setup();
    await progress.start(TARGET);
    await expect(progress.deliver(TARGET, "a", async () => { throw new Error("send failed"); })).rejects.toThrow();
    const send = vi.fn(async () => {});
    await progress.deliver(TARGET, "error line", send);
    expect(send).toHaveBeenCalledOnce();
    expect(log.filter((l) => l.startsWith("delete"))).toHaveLength(1);
  });

  it("dismiss deletes the placeholder, or says it is done when it cannot", async () => {
    const ok = setup();
    await ok.progress.start(TARGET);
    await ok.progress.dismiss(TARGET);
    expect(ok.log.slice(1)).toEqual(["delete:55"]);
    const stuck = setup({ deleteFails: true });
    await stuck.progress.start(TARGET);
    await stuck.progress.dismiss(TARGET);
    expect(stuck.log.slice(1)).toEqual([`edit:55:${PLACEHOLDER_DONE_LINE}`]);
  });

  it("does nothing more once cleared: no late edit, and a failed send leaves nothing to clean", async () => {
    const { progress, log, advance } = setup();
    await progress.start(TARGET);
    await progress.dismiss(TARGET);
    advance(10_000);
    progress.show(TARGET, "Reading the votes…");
    await progress.dismiss(TARGET);
    expect(log.slice(1)).toEqual(["delete:55"]);
  });

  it("works without a placeholder when it could not be posted", async () => {
    const { progress, api } = setup({ sendFails: true });
    await progress.start(TARGET);
    progress.show(TARGET, "x");
    const send = vi.fn(async () => {});
    await progress.deliver(TARGET, "answer", send);
    expect(send).toHaveBeenCalledOnce();
    expect(api.editMessage).not.toHaveBeenCalled();
    expect(api.deleteMessage).not.toHaveBeenCalled();
  });

  it("keeps typing on until stopped", () => {
    const { progress, log, tick, stop } = setup();
    const end = progress.typing(TARGET.chatId);
    tick();
    expect(log).toEqual(["typing", "typing"]);
    end();
    expect(stop).toHaveBeenCalledOnce();
  });
});
