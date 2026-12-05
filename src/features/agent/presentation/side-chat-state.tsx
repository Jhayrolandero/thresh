"use client";

import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

import { AGENT_NAME } from "../domain/onboarding";
import { AgentAvatar } from "./agent-avatar";

type SideChatState = {
  open: boolean;
  /** The drawer goes wide (about 70% of the viewport). */
  wide: boolean;
  setOpen: (open: boolean) => void;
  setWide: (wide: boolean) => void;
};

const SideChatContext = createContext<SideChatState | null>(null);

/**
 * Whether the side chat drawer is open and how wide, shared by the "Ask the agent" button, the shortcut and the drawer.
 * It lives in the treasury layout, so it stays across Dashboard, Rules and Alerts (and so does the conversation).
 */
export function SideChatProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [wide, setWide] = useState(false);
  const value = useMemo(() => ({ open, wide, setOpen, setWide }), [open, wide]);

  // ⌘K / Ctrl+K toggles the drawer. Skipped when an earlier handler already took the key.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key.toLowerCase() !== "k") return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return;
      event.preventDefault();
      setOpen((isOpen) => !isOpen);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return <SideChatContext.Provider value={value}>{children}</SideChatContext.Provider>;
}

/** The drawer's state; null outside the treasury layout (the header's button then draws nothing). */
export function useSideChatState(): SideChatState | null {
  return useContext(SideChatContext);
}

/** The closed state (SideChat low-fi board: "Ask the agent" opens a side chat on any page): a fixed button bottom-right, hidden while the drawer is open. */
export function AskAgentButton() {
  const chat = useSideChatState();
  if (!chat || chat.open) return null;
  return (
    <button
      type="button"
      onClick={() => chat.setOpen(true)}
      className="fixed right-7 bottom-6 z-20 inline-flex h-11 shrink-0 cursor-pointer items-center gap-2.5 rounded-[10px] border border-[#FF7A1A] bg-[#FF7A1A] py-0 pr-4 pl-2 text-sm font-semibold whitespace-nowrap text-[#0B0D0C] shadow-[0_8px_24px_-10px_rgba(255,122,26,0.7)] outline-none transition-colors hover:border-[#FF8C3A] hover:bg-[#FF8C3A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <span className="grid size-7 shrink-0 place-items-center rounded-[7px] bg-[#0B0D0C]">
        <AgentAvatar size={18} />
      </span>
      Ask the agent
      <kbd className="border border-[rgba(0,0,0,0.35)] px-[5px] font-mono text-[11px] leading-4 text-[#0B0D0C]">⌘K</kbd>
      <span className="sr-only"> ({AGENT_NAME} can read this treasury and draft votes)</span>
    </button>
  );
}
