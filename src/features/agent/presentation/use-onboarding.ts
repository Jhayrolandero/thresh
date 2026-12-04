"use client";

import { DefaultChatTransport, readUIMessageStream } from "ai";
import { useCallback, useEffect, useRef, useState } from "react";

import type { OnboardOutcome, OnboardStep } from "../domain/onboarding";
import { ONBOARD_API_PATH, type OnboardUIMessage } from "./onboard-message";

export type OnboardPhase = "idle" | "running" | "done" | "error";

export type OnboardState = {
  phase: OnboardPhase;
  text: string;
  steps: OnboardStep[];
  outcome: OnboardOutcome | null;
  startedAt: number | null;
  finishedAt: number | null;
};

const IDLE: OnboardState = { phase: "idle", text: "", steps: [], outcome: null, startedAt: null, finishedAt: null };

/**
 * Sends the pasted text to the onboarding route and follows its UI message
 * stream (AI SDK DefaultChatTransport + readUIMessageStream): step rows as
 * they run, then the outcome. A new start cancels the previous run.
 */
export function useOnboarding() {
  const [state, setState] = useState<OnboardState>(IDLE);
  const controller = useRef<AbortController | null>(null);

  useEffect(() => () => controller.current?.abort(), []);

  const start = useCallback(async (text: string) => {
    controller.current?.abort();
    const current = new AbortController();
    controller.current = current;
    setState({ ...IDLE, phase: "running", text, startedAt: Date.now() });

    try {
      const transport = new DefaultChatTransport<OnboardUIMessage>({ api: ONBOARD_API_PATH });
      const stream = await transport.sendMessages({
        trigger: "submit-message",
        chatId: "onboard",
        messageId: undefined,
        abortSignal: current.signal,
        messages: [{ id: "onboard-user", role: "user", parts: [{ type: "text", text }] }],
      });
      let outcome: OnboardOutcome | null = null;
      for await (const message of readUIMessageStream<OnboardUIMessage>({ stream, terminateOnError: true })) {
        if (current.signal.aborted) return;
        const steps = message.parts.flatMap((part) => (part.type === "data-step" ? [part.data] : []));
        const outcomePart = message.parts.find((part) => part.type === "data-outcome");
        outcome = outcomePart?.type === "data-outcome" ? outcomePart.data : null;
        setState((s) => ({ ...s, steps, outcome }));
      }
      if (current.signal.aborted) return;
      setState((s) => ({ ...s, phase: outcome ? "done" : "error", finishedAt: Date.now() }));
    } catch {
      if (current.signal.aborted) return;
      setState((s) => ({ ...s, phase: "error", finishedAt: Date.now() }));
    }
  }, []);

  return { ...state, start };
}

/** Ticks while running so the card can show elapsed time. */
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
