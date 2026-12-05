"use client";

import { MessageSquarePlusIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { NEW_CHAT_TITLE, threadDate, type ThreadSummary } from "../domain/side-chat";

/**
 * The thread list (history button, or the title's chevron): this wallet's chats about this treasury, last used first, each
 * with its title (the first question) and date. Picking one loads it; "New chat" starts an empty one.
 */
export function SideChatThreads({ threads, activeId, now, onOpen, onNew }: { threads: ThreadSummary[]; activeId: string; now: number; onOpen: (id: string) => void; onNew: () => void }) {
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-3" role="list" aria-label="Chats">
      <button
        type="button"
        onClick={onNew}
        className="flex cursor-pointer items-center gap-2.5 rounded-lg px-3 py-2.5 text-left text-sm font-medium outline-none transition-colors hover:bg-raise focus-visible:outline-2 focus-visible:outline-ring"
      >
        <MessageSquarePlusIcon className="size-4 text-primary" strokeWidth={1.75} aria-hidden="true" />
        {NEW_CHAT_TITLE}
      </button>
      {threads.length === 0 && <p className="px-3 py-2 text-[13px] text-dim">No earlier chats about this treasury yet.</p>}
      {threads.map((thread) => (
        <button
          key={thread.id}
          type="button"
          role="listitem"
          aria-current={thread.id === activeId ? "true" : undefined}
          onClick={() => onOpen(thread.id)}
          className={cn(
            "flex cursor-pointer items-baseline gap-3 rounded-lg px-3 py-2.5 text-left text-sm outline-none transition-colors hover:bg-raise focus-visible:outline-2 focus-visible:outline-ring",
            thread.id === activeId && "bg-raise",
          )}
        >
          <span className="min-w-0 flex-1 truncate">{thread.title}</span>
          <span className="shrink-0 font-mono text-[11.5px] text-dim">{threadDate(thread.updatedAt, now)}</span>
        </button>
      ))}
    </div>
  );
}
