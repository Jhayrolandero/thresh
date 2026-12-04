"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { shortenAddress } from "@/features/treasury/domain/solana-address";

import { MAX_CHAT_TEXT } from "../domain/chat-history";
import { ChatComposer } from "./chat-composer";
import { PublicTreasuryCards } from "./public-treasury-cards";
import { QuickPromptChips } from "./quick-prompt-chips";
import { ThreshTurn } from "./thresh-turn";
import { useThreshChat } from "./use-thresh-chat";

/**
 * The home page: HFHome until the first message (hero, composer, public
 * treasuries, chips), then the conversation with Thresh with the composer
 * pinned under it. Any text can be sent; Thresh works out what it is.
 */
export function ThreshChat({ hero, initialDraft }: { hero: ReactNode; initialDraft?: string }) {
  const chat = useThreshChat();
  const [draft, setDraft] = useState(initialDraft?.slice(0, MAX_CHAT_TEXT) ?? "");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const send = (text: string) => {
    chat.send(text);
    setDraft("");
  };
  // Keeps the newest words in view while the answer streams in.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [chat.turns]);

  if (chat.turns.length === 0) {
    return (
      <div className="m-auto flex w-full max-w-[680px] flex-col gap-[22px] pt-10">
        {hero}
        <ChatComposer value={draft} onChange={setDraft} onSend={send} sending={chat.running} textareaRef={composerRef} autoFocus />
        <PublicTreasuryCards onPick={send} />
        <QuickPromptChips
          onPick={(prompt) => {
            setDraft(prompt);
            composerRef.current?.focus();
          }}
        />
      </div>
    );
  }

  const focusComposer = () => composerRef.current?.focus();
  const found = chat.turns.findLast((turn) => turn.outcome?.result?.address)?.outcome?.result;

  return (
    <>
      <header className="-mx-8 flex items-center border-b border-border px-8 py-[18px]">
        <div className="flex flex-col gap-1">
          <span className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold">New treasury</h1>
            <SettingUpBadge />
          </span>
          <span className="min-h-[18px] font-mono text-xs text-dim">
            {found?.address ? `${shortenAddress(found.address)}${found.network === "devnet" ? " · devnet" : ""}` : null}
          </span>
        </div>
      </header>
      <div className="flex flex-1 justify-center pt-7">
        <div className="flex w-full max-w-[720px] flex-col gap-[18px]">
          {chat.turns.map((turn, index) => (
            <ThreshTurn
              key={turn.id}
              turn={turn}
              latest={index === chat.turns.length - 1}
              onRetry={() => {
                chat.retry();
                focusComposer();
              }}
              onCheckAnother={focusComposer}
            />
          ))}
          <div ref={endRef} className="scroll-mb-44" />
        </div>
      </div>
      <div className="sticky bottom-0 -mx-8 mt-6 flex justify-center border-t border-border bg-background px-8 pt-[18px] pb-6">
        <div className="w-full max-w-[720px]">
          <ChatComposer
            value={draft}
            onChange={setDraft}
            onSend={send}
            sending={chat.running}
            textareaRef={composerRef}
            placeholder="Ask Thresh, or paste another address"
            autoFocus
          />
        </div>
      </div>
    </>
  );
}

/** The sparkle badge from HFOnboard. */
function SettingUpBadge() {
  return (
    <span className="inline-flex h-[22px] items-center gap-[5px] rounded-full border border-primary/35 bg-primary/12 px-2 text-xs font-medium whitespace-nowrap text-primary">
      <svg
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.75"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="block shrink-0"
      >
        <path d="M12 3l1.9 5.8L20 10l-6.1 1.2L12 17l-1.9-5.8L4 10l6.1-1.2z" />
        <path d="M19 17v4" />
        <path d="M17 19h4" />
      </svg>
      Setting up
    </span>
  );
}
