"use client";

import { useEffect, useState } from "react";

import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import type { ChatContextView } from "../application/side-chat-context";

const NONE: ChatContextView = { context: { totalValueUsd: null, brokenRules: null, newAlerts: null }, mentions: { coins: [], rules: [], addresses: [] } };

/**
 * What the page shows (value, broken rules, new alerts) and what the @ menu offers, read once when the drawer first
 * opens and again when the treasury changes. Until it arrives, or if it fails, there is no line and no mentions (never a guess).
 */
export function useChatContext(address: string, network: SolanaNetwork, enabled: boolean): ChatContextView {
  const key = `${address}:${network}`;
  const [loaded, setLoaded] = useState<{ key: string; view: ChatContextView } | null>(null);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    fetch(`/api/side-chat/context?${new URLSearchParams({ address, network })}`, { signal: controller.signal, cache: "no-store" })
      .then((response) => (response.ok ? (response.json() as Promise<ChatContextView>) : Promise.reject(new Error("not loaded"))))
      .catch((): ChatContextView => NONE)
      .then((view) => {
        if (!controller.signal.aborted) setLoaded({ key, view });
      });
    return () => controller.abort();
  }, [key, address, network, enabled]);
  return loaded?.key === key ? loaded.view : NONE;
}
