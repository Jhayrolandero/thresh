"use client";

import { useState, type RefObject } from "react";
import { ArrowUpIcon, AtSignIcon, BellIcon, DatabaseIcon, LayoutDashboardIcon, ListChecksIcon, ShieldCheckIcon, SlashIcon, XIcon, type LucideIcon } from "lucide-react";

import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { cn } from "@/lib/utils";

import { AGENT_NAME } from "../domain/onboarding";
import { PAGE_LABELS, SLASH_ACTIONS, filterMentions, matchActions, menuAt, withAction, type ChatPage, type Mention, type MentionOptions } from "../domain/side-chat";
import { GrowingTextarea } from "./chat-composer";
import { SideChatMenu, type MenuItem } from "./side-chat-menu";

export const PAGE_ICONS: Record<ChatPage, LucideIcon> = { dashboard: LayoutDashboardIcon, rules: ListChecksIcon, alerts: BellIcon };

const SMALL_ICON_BUTTON = "grid size-[30px] shrink-0 cursor-pointer place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-raise hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

/**
 * The side chat's composer (HFSideChat boards): the text area, a page chip (take it off and the turn goes without the
 * page), the @ and / buttons, the hint and the send button, then the footer lines. Typing "/" opens the actions,
 * "@" the mentions (arrows move, Enter picks). It takes text while Thresh works too: that becomes the queued note.
 */
export function SideChatComposer({
  value,
  onChange,
  onSend,
  running,
  replied,
  page,
  pageOn,
  onPageOff,
  options,
  onMention,
  textareaRef,
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  /** Thresh is working: what is sent waits as a note. */
  running: boolean;
  /** The conversation has an answer: "Ask a follow-up…" and no hint. */
  replied: boolean;
  page: ChatPage;
  /** The page chip is on: the turn goes with the page (and its treasury). */
  pageOn: boolean;
  onPageOff: () => void;
  options: MentionOptions;
  /** A mention was picked: its token is in the text now. */
  onMention: (mention: Mention) => void;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
}) {
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState(false);
  const PageIcon = PAGE_ICONS[page];

  const menu = dismissed ? null : menuAt(value, caret);
  const mentionPool = [...options.coins, ...options.rules, ...options.addresses];
  const items: MenuItem[] = !menu
    ? []
    : menu.kind === "slash"
      ? [...matchActions(menu.query).map((action): MenuItem => ({ kind: "action", action })), ...mentionPool.map((mention): MenuItem => ({ kind: "mention", mention }))]
      : filterMentions(mentionPool, menu.query).map((mention): MenuItem => ({ kind: "mention", mention }));
  const current = Math.min(active, Math.max(0, items.length - 1));

  const canSend = value.trim().length > 0;
  const submit = () => {
    if (canSend) onSend(value);
  };

  const edit = (next: string, position: number) => {
    onChange(next);
    setCaret(position);
    setActive(0);
    setDismissed(false);
    // The caret moves after React has put the new text in.
    requestAnimationFrame(() => textareaRef.current?.setSelectionRange(position, position));
  };

  const pick = (item: MenuItem) => {
    if (!menu) return;
    if (item.kind === "action") {
      const next = withAction(value, menu.from, caret, item.action.command);
      edit(next.text, next.caret);
      return;
    }
    const token = `${item.mention.token} `;
    onMention(item.mention);
    edit(value.slice(0, menu.from) + token + value.slice(caret), menu.from + token.length);
  };

  const insertAt = () => {
    const position = textareaRef.current?.selectionStart ?? value.length;
    const needsSpace = position > 0 && !/\s/.test(value[position - 1] ?? "");
    const insert = needsSpace ? " @" : "@";
    edit(value.slice(0, position) + insert + value.slice(position), position + insert.length);
    textareaRef.current?.focus();
  };
  /** The / button: puts a "/" at the caret (after a space when a word is just before it) and the menu opens for it. */
  const openActions = () => {
    const position = textareaRef.current?.selectionStart ?? value.length;
    // The actions open for a lone "/" at the very start; anywhere else a "/" is plain text, so only an empty composer gets one.
    if (value === "") {
      edit("/", 1);
    } else {
      const needsSpace = !/\s/.test(value[position - 1] ?? "");
      const insert = needsSpace ? " /" : "/";
      edit(value.slice(0, position) + insert + value.slice(position), position + insert.length);
    }
    textareaRef.current?.focus();
  };

  return (
    <div className="flex flex-col">
      <div className="relative">
        {menu && <SideChatMenu items={items} active={current} showActions={menu.kind === "slash"} onPick={pick} onHover={setActive} />}
        <form
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
          className={cn(
            "rounded-[14px] border border-line-2 bg-card px-3.5 pt-3.5 pb-2.5 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)] transition-shadow",
            "focus-within:border-primary/35 focus-within:shadow-[0_0_0_3px_rgba(255,90,38,0.12),0_24px_60px_-12px_rgba(0,0,0,0.7)]",
          )}
        >
          <GrowingTextarea
            textareaRef={textareaRef}
            value={value}
            onChange={(next) => {
              onChange(next);
              setCaret(textareaRef.current?.selectionStart ?? next.length);
              setActive(0);
              setDismissed(false);
            }}
            onKeyDown={(event) => {
              // Enter while an input method is composing picks a character; it must not send.
              if (event.nativeEvent.isComposing) return;
              if (menu && items.length > 0) {
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  setActive((current + (event.key === "ArrowDown" ? 1 : items.length - 1)) % items.length);
                  return;
                }
                if (event.key === "Enter" || event.key === "Tab") {
                  event.preventDefault();
                  pick(items[current]);
                  return;
                }
              }
              if (menu && event.key === "Escape") {
                event.preventDefault();
                setDismissed(true);
                return;
              }
              if (event.key !== "Enter" || event.shiftKey) return;
              event.preventDefault();
              submit();
            }}
            onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
            placeholder={running ? `Add a note — it sends when ${AGENT_NAME} is done…` : replied ? "Ask a follow-up…" : "Ask, or type / for actions"}
            rows={2}
            className="min-h-10 px-0 py-0 text-[15px] leading-normal"
          />
          <div className="mt-2 flex items-center gap-1.5">
            {pageOn && (
              <span className="inline-flex h-[22px] items-center gap-1.5 rounded-full border border-line-2 pr-1 pl-2 text-xs font-medium text-muted-foreground">
                <PageIcon className="size-3" strokeWidth={1.75} aria-hidden="true" />
                {PAGE_LABELS[page]}
                <button type="button" onClick={onPageOff} aria-label="Ask without the page" title="Ask without the page" className="grid size-4 cursor-pointer place-items-center rounded-full outline-none hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
                  <XIcon className="size-[11px]" strokeWidth={1.75} aria-hidden="true" />
                </button>
              </span>
            )}
            <button type="button" onClick={insertAt} aria-label="Mention a coin, rule or address" title="Mention" className={SMALL_ICON_BUTTON}>
              <AtSignIcon className="size-[15px]" strokeWidth={1.75} />
            </button>
            <button type="button" onClick={openActions} aria-label="Actions" title={SLASH_ACTIONS.map((action) => action.command).join(" ")} className={SMALL_ICON_BUTTON}>
              <SlashIcon className="size-3.5" strokeWidth={1.75} />
            </button>
            {!replied && <span className="ml-1 text-xs text-dim">@ a coin · / an action</span>}
            <button
              type="submit"
              disabled={!canSend}
              aria-label={running ? "Queue this note" : "Send"}
              className="ml-auto grid size-[34px] shrink-0 cursor-pointer place-items-center rounded-lg border border-primary bg-primary text-primary-foreground shadow-[0_8px_24px_-10px_rgba(255,90,38,0.7)] transition-colors outline-none hover:border-[#ff7347] hover:bg-[#ff7347] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-primary disabled:hover:bg-primary"
            >
              <ArrowUpIcon className="size-[17px]" strokeWidth={2.2} aria-hidden="true" />
            </button>
          </div>
        </form>
      </div>
      <p className="mt-2 flex items-center gap-1.5 text-[11.5px] text-dim">
        <ShieldCheckIcon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden="true" />
        Can read and draft. Can&apos;t sign or move money.
        <span className="ml-auto flex shrink-0 items-center gap-1.5">
          <DatabaseIcon className="size-3" strokeWidth={1.75} aria-hidden="true" />
          {COINGECKO_ATTRIBUTION}
        </span>
      </p>
    </div>
  );
}
