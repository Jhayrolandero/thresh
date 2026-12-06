"use client";

import { DefaultChatTransport, readUIMessageStream } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { Mention } from "../domain/side-chat";

import { toRequestMessages, type ChatTurnState } from "./chat-turn";
import { ONBOARD_API_PATH, type OnboardUIMessage } from "./onboard-message";

/** Where the conversation is posted and what is sent beside it; the home page uses the defaults. */
export type ThreshChatOptions = {
  /** The route that answers; the home chat's by default. */
  api?: string;
  /** Sent with every message (the side chat: which treasury and page). Read at send time, so it can change between sends. */
  body?: Record<string, unknown>;
  /** Turns already on screen (a saved thread). */
  initialTurns?: ChatTurnState[];
  /** Awaited before each send (the side chat makes sure the visitor has a guest cookie). Must not throw. */
  beforeSend?: () => Promise<void>;
};

/**
 * The conversation with Thresh. Every send posts the whole conversation (AI
 * SDK DefaultChatTransport) and follows the reply as a UI message stream
 * (readUIMessageStream): step rows as tools run, the answer as it is written,
 * then the outcome. A turn that is still running blocks the next send.
 */
export function useThreshChat({ api = ONBOARD_API_PATH, body, initialTurns = [], beforeSend }: ThreshChatOptions = {}) {
  const router = useRouter();
  const [turns, setTurns] = useState<ChatTurnState[]>(initialTurns);
  const controller = useRef<AbortController | null>(null);
  const counter = useRef(0);
  const bodyRef = useRef(body);
  const beforeSendRef = useRef(beforeSend);
  useEffect(() => {
    bodyRef.current = body;
    beforeSendRef.current = beforeSend;
  });

  useEffect(() => () => controller.current?.abort(), []);

  const running = turns.at(-1)?.phase === "running";

  /**
   * Runs one turn after `base`, the turns that stay. `network`: a Squad card's network, sent beside the text.
   * `retry`: the same question again, so a route that keeps the conversation can replace the failed try.
   */
  const run = useCallback(async (text: string, base: ChatTurnState[], network?: SolanaNetwork, again: { retry?: boolean; regenerate?: string } = {}, mentions: Mention[] = []) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const id = `turn-${(counter.current += 1)}`;
    const patch = (change: Partial<ChatTurnState>) => setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...change } : t)));
    setTurns([...base, { id, text, ...(network ? { network } : {}), ...(mentions.length > 0 ? { mentions } : {}), steps: [], streamed: "", outcome: null, rules: null, phase: "running", startedAt: Date.now(), finishedAt: null }]);

    try {
      await beforeSendRef.current?.();
      if (current.signal.aborted) return;
      const transport = new DefaultChatTransport<OnboardUIMessage>({ api });
      const stream = await transport.sendMessages({
        trigger: "submit-message",
        chatId: "thresh",
        messageId: undefined,
        abortSignal: current.signal,
        messages: toRequestMessages(base, text),
        body: {
          ...bodyRef.current,
          ...(network ? { network } : {}),
          ...(mentions.length > 0 ? { mentions: mentions.map(({ kind, label, ref }) => ({ kind, label, ref })) } : {}),
          ...(again.retry ? { retry: true } : {}),
          ...(again.regenerate ? { regenerate: again.regenerate } : {}),
        },
      });
      let answered = false;
      let renamed = false;
      for await (const message of readUIMessageStream<OnboardUIMessage>({ stream, terminateOnError: true })) {
        if (current.signal.aborted) return;
        const outcomePart = message.parts.find((part) => part.type === "data-outcome");
        const outcome = outcomePart?.type === "data-outcome" ? outcomePart.data : null;
        answered = outcome !== null;
        const rulesPart = message.parts.find((part) => part.type === "data-rules");
        const votesPart = message.parts.find((part) => part.type === "data-votes");
        const squadsPart = message.parts.find((part) => part.type === "data-squads");
        const accessPart = message.parts.find((part) => part.type === "data-access");
        const compiledPart = message.parts.find((part) => part.type === "data-compiled");
        const savedPart = message.parts.find((part) => part.type === "data-saved");
        renamed ||= message.parts.some((part) => part.type === "data-renamed");
        patch({
          rules: rulesPart?.type === "data-rules" ? rulesPart.data : null,
          votes: votesPart?.type === "data-votes" ? votesPart.data : undefined,
          squads: squadsPart?.type === "data-squads" ? squadsPart.data : undefined,
          access: accessPart?.type === "data-access" ? accessPart.data : undefined,
          compiled: compiledPart?.type === "data-compiled" ? compiledPart.data : undefined,
          questionId: savedPart?.type === "data-saved" ? savedPart.data.questionId : undefined,
          unsaved: message.parts.some((part) => part.type === "data-unsaved") || undefined,
          steps: message.parts.flatMap((part) => (part.type === "data-step" ? [part.data] : [])),
          streamed: message.parts.findLast((part) => part.type === "text")?.text ?? "",
          outcome,
        });
      }
      if (current.signal.aborted) return;
      patch({ phase: answered ? "done" : "error", finishedAt: Date.now() });
      // A route handler cannot refresh what is on screen: the sidebar and header re-read the new name.
      if (renamed) router.refresh();
    } catch {
      if (current.signal.aborted) return;
      patch({ phase: "error", finishedAt: Date.now() });
    }
  }, [api, router]);

  const send = useCallback(
    (text: string, network?: SolanaNetwork, mentions?: Mention[]) => {
      if (!text.trim() || running) return;
      void run(text, turns, network, {}, mentions);
    },
    [run, running, turns],
  );

  /** Asks the last message again, in place of its failed or offline answer. */
  const retry = useCallback(() => {
    const last = turns.at(-1);
    if (!last || last.phase === "running") return;
    void run(last.text, turns.slice(0, -1), last.network, { retry: true }, last.mentions);
  }, [run, turns]);

  /**
   * Asks the last message again after a good answer, in place of it: the saved question's id goes with it (when there is one),
   * so the server leaves the old answer out of what the model sees and removes it once the new one is saved.
   */
  const regenerate = useCallback(() => {
    const last = turns.at(-1);
    if (!last || last.phase === "running") return;
    void run(last.text, turns.slice(0, -1), last.network, { regenerate: last.questionId }, last.mentions);
  }, [run, turns]);

  return { turns, running, send, retry, regenerate };
}

/** Ticks while a turn runs so its card can show elapsed time. */
export function useElapsed(startedAt: number | null, finishedAt: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (startedAt === null || finishedAt !== null) return;
    const timer = setInterval(() => setNow(Date.now()), 100);
    return () => clearInterval(timer);
  }, [startedAt, finishedAt]);
  if (startedAt === null) return 0;
  return Math.max(0, (finishedAt ?? now) - startedAt);
}
