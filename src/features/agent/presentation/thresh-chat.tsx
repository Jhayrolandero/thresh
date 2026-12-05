"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

import { shortenAddress } from "@/features/treasury/domain/solana-address";

import { MAX_CHAT_TEXT } from "../domain/chat-history";
import type { SquadPick } from "../domain/member-squads";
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
export type ChatAccount = { wallet: string; walletName: string | null };

export function ThreshChat({ hero, initialDraft, account = null }: { hero: ReactNode; initialDraft?: string; account?: ChatAccount | null }) {
  const chat = useThreshChat();
  const [draft, setDraft] = useState(initialDraft?.slice(0, MAX_CHAT_TEXT) ?? "");
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const send = (text: string) => {
    chat.send(text);
    setDraft("");
  };
  /** "Check this Squad": the address as the message, the card's network beside it so onboarding starts there. */
  const checkSquad = (squad: SquadPick) => {
    chat.send(squad.multisig, squad.network);
    setDraft("");
  };
  // Keeps the newest words in view while the answer streams in.
  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [chat.turns]);

  if (chat.turns.length === 0) {
    return (
      <div className="flex flex-1 flex-col">
        <section className="relative overflow-hidden border-b border-border">
          <div className="t-band absolute inset-0 opacity-20" aria-hidden />
          <div className="absolute inset-0 bg-[radial-gradient(ellipse_60%_90%_at_50%_100%,rgba(10,10,10,0.95),rgba(10,10,10,0.4))]" aria-hidden />
          <div className="relative mx-auto flex max-w-[760px] flex-col gap-6 px-6 pt-24 pb-10">
            {hero}
            <ChatComposer hero value={draft} onChange={setDraft} onSend={send} sending={chat.running} textareaRef={composerRef} autoFocus />
            <QuickPromptChips
              onPick={(prompt) => {
                setDraft(prompt);
                composerRef.current?.focus();
              }}
            />
          </div>
        </section>
        <PublicTreasuryCards onPick={send} />
      </div>
    );
  }

  const focusComposer = () => composerRef.current?.focus();
  const found = chat.turns.findLast((turn) => turn.outcome?.result?.address)?.outcome?.result;
  const checking = chat.running && (chat.turns.at(-1)?.steps.length ?? 0) > 0;
  const placeholder = chat.running
    ? checking
      ? "Thresh is checking this address…"
      : "Thresh is replying…"
    : found
      ? "Ask Thresh about this treasury, or add a rule in your own words"
      : "Ask Thresh, or paste another address";

  return (
    <div className="mx-auto flex w-full max-w-[760px] flex-1 flex-col gap-5 px-6 py-10">
      {account && <SignedInPill account={account} />}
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
          onCheckSquad={checkSquad}
        />
      ))}
      <div className="flex-1" />
      <ChatComposer value={draft} onChange={setDraft} onSend={send} sending={chat.running} textareaRef={composerRef} placeholder={placeholder} autoFocus />
      <div ref={endRef} className="scroll-mb-8" />
    </div>
  );
}

/** Main-squads' "Signed in with [wallet] · [address]" above the conversation. */
function SignedInPill({ account }: { account: ChatAccount }) {
  return (
    <div className="inline-flex h-[26px] items-center gap-2 self-center border border-border px-2.5 font-mono text-[11.5px] text-muted-foreground" data-signed-in="">
      <span className="size-1.5 rounded-full bg-foreground" aria-hidden />
      {account.walletName ? `Signed in with ${account.walletName} · ${shortenAddress(account.wallet)}` : `Signed in · ${shortenAddress(account.wallet)}`}
    </div>
  );
}
