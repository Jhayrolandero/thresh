"use client";

import { DefaultChatTransport, readUIMessageStream } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { toRequestMessages, type ChatTurnState } from "./chat-turn";
import { ONBOARD_API_PATH, type OnboardUIMessage } from "./onboard-message";

/**
 * The conversation with Thresh. Every send posts the whole conversation (AI
 * SDK DefaultChatTransport) and follows the reply as a UI message stream
 * (readUIMessageStream): step rows as tools run, the answer as it is written,
 * then the outcome. A turn that is still running blocks the next send.
 */
export function useThreshChat() {
  const router = useRouter();
  const [turns, setTurns] = useState<ChatTurnState[]>([]);
  const controller = useRef<AbortController | null>(null);
  const counter = useRef(0);

  useEffect(() => () => controller.current?.abort(), []);

  const running = turns.at(-1)?.phase === "running";

  /** Runs one turn after `base`, the turns that stay. `network`: a Squad card's network, sent beside the text. */
  const run = useCallback(async (text: string, base: ChatTurnState[], network?: SolanaNetwork) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    const id = `turn-${(counter.current += 1)}`;
    const patch = (change: Partial<ChatTurnState>) => setTurns((all) => all.map((t) => (t.id === id ? { ...t, ...change } : t)));
    setTurns([...base, { id, text, ...(network ? { network } : {}), steps: [], streamed: "", outcome: null, rules: null, phase: "running", startedAt: Date.now(), finishedAt: null }]);

    try {
      const transport = new DefaultChatTransport<OnboardUIMessage>({ api: ONBOARD_API_PATH });
      const stream = await transport.sendMessages({
        trigger: "submit-message",
        chatId: "thresh",
        messageId: undefined,
        abortSignal: current.signal,
        messages: toRequestMessages(base, text),
        ...(network ? { body: { network } } : {}),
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
        renamed ||= message.parts.some((part) => part.type === "data-renamed");
        patch({
          rules: rulesPart?.type === "data-rules" ? rulesPart.data : null,
          votes: votesPart?.type === "data-votes" ? votesPart.data : undefined,
          squads: squadsPart?.type === "data-squads" ? squadsPart.data : undefined,
          access: accessPart?.type === "data-access" ? accessPart.data : undefined,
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
  }, [router]);

  const send = useCallback(
    (text: string, network?: SolanaNetwork) => {
      if (!text.trim() || running) return;
      void run(text, turns, network);
    },
    [run, running, turns],
  );

  /** Asks the last message again, in place of its failed or offline answer. */
  const retry = useCallback(() => {
    const last = turns.at(-1);
    if (!last || last.phase === "running") return;
    void run(last.text, turns.slice(0, -1), last.network);
  }, [run, turns]);

  return { turns, running, send, retry };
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
