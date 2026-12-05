"use client";

import { ListChecksIcon, VoteIcon, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { ChatAction, Mention, SLASH_ACTIONS } from "../domain/side-chat";

const ACTION_ICONS: Record<ChatAction, LucideIcon> = { rule: ListChecksIcon, vote: VoteIcon };

/** One thing the menu can pick: an action or a mention. The list the arrows walk is the actions, then the mentions. */
export type MenuItem = { kind: "action"; action: (typeof SLASH_ACTIONS)[number] } | { kind: "mention"; mention: Mention };

const SWATCHES = ["bg-primary", "bg-foreground", "bg-dim"];

function swatch(mention: Mention, index: number): string {
  return mention.kind === "coin" ? SWATCHES[index % SWATCHES.length] : "bg-muted-foreground";
}

const mentionText = (mention: Mention) => (mention.kind === "rule" ? `@rule: ${mention.label}` : `@${mention.label}`);

/**
 * The / and @ menu above the composer (HFSideChatSlash): Actions (only what a tool really does), then Mention chips (coins the treasury
 * holds, its rules, addresses it has dealt with). The highlighted row is what Enter picks.
 */
export function SideChatMenu({ items, active, showActions, onPick, onHover }: { items: MenuItem[]; active: number; showActions: boolean; onPick: (item: MenuItem) => void; onHover: (index: number) => void }) {
  const actions = items.flatMap((item, index) => (item.kind === "action" ? [{ item, index }] : []));
  const mentions = items.flatMap((item, index) => (item.kind === "mention" ? [{ item, index }] : []));
  if (items.length === 0) return null;
  return (
    <div role="listbox" aria-label={showActions ? "Actions and mentions" : "Mentions"} className="absolute right-0 bottom-full left-0 z-40 mb-2 rounded-xl border border-line-2 bg-card p-1.5 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7)]">
      {showActions && actions.length > 0 && (
        <>
          <div className="px-2.5 py-1.5 font-mono text-[11px] tracking-[0.06em] text-dim uppercase">Actions</div>
          {actions.map(({ item, index }) => {
            if (item.kind !== "action") return null;
            const Icon = ACTION_ICONS[item.action.id];
            const on = index === active;
            return (
              <div
                key={item.action.id}
                role="option"
                aria-selected={on}
                onMouseDown={(event) => {
                  event.preventDefault();
                  onPick(item);
                }}
                onMouseEnter={() => onHover(index)}
                className={cn("flex cursor-pointer items-center gap-2.5 rounded-md px-2.5 py-2", on && "bg-raise")}
              >
                <Icon className={cn("size-[15px] shrink-0", on ? "text-primary" : "text-dim")} strokeWidth={1.75} aria-hidden="true" />
                <span className="w-[74px] shrink-0 font-mono text-[13px]">{item.action.command}</span>
                <span className="text-[13px] text-muted-foreground">{item.action.description}</span>
                {on && <kbd className="ml-auto rounded border border-b-2 border-line-2 px-1.5 font-mono text-[11px] leading-4 text-muted-foreground">↵</kbd>}
              </div>
            );
          })}
        </>
      )}
      {mentions.length > 0 && (
        <>
          {showActions && actions.length > 0 && <div className="my-1.5 h-px bg-border" />}
          <div className="px-2.5 py-1.5 font-mono text-[11px] tracking-[0.06em] text-dim uppercase">Mention</div>
          <div className="flex flex-wrap gap-1.5 px-2.5 pt-1 pb-2">
            {mentions.map(({ item, index }, position) => {
              if (item.kind !== "mention") return null;
              const on = index === active;
              return (
                <span
                  key={item.mention.token}
                  role="option"
                  aria-selected={on}
                  onMouseDown={(event) => {
                    event.preventDefault();
                    onPick(item);
                  }}
                  onMouseEnter={() => onHover(index)}
                  className={cn("inline-flex h-[22px] cursor-pointer items-center gap-1.5 rounded-full border px-2 font-mono text-[11.5px]", on ? "border-primary/60 bg-raise" : "border-line-2")}
                >
                  <span className={cn("size-[7px] shrink-0 rounded-[2px]", swatch(item.mention, position))} aria-hidden="true" />
                  {mentionText(item.mention)}
                </span>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}
