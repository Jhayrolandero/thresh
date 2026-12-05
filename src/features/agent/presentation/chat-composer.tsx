"use client";

import { useLayoutEffect, type KeyboardEvent, type RefObject, type SyntheticEvent } from "react";
import { ArrowUpIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import { MAX_CHAT_TEXT } from "../domain/chat-history";

/** The textarea grows with its text up to this, then scrolls. */
const MAX_HEIGHT_PX = 200;

/**
 * HFHome's composer: a text area that grows as you type, the helper line and
 * the send button. Any text is sent: there is no format check here, Thresh
 * works out what it is. Enter sends, Shift+Enter starts a new line.
 */
export function ChatComposer({
  value,
  onChange,
  onSend,
  sending,
  textareaRef,
  autoFocus,
  hero = false,
  placeholder = "Paste an address, e.g. 8sjM83a4…oEg4bUJ, and tell me what matters to your group",
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  /** A reply is on its way: typing stays open, sending waits. */
  sending: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  autoFocus?: boolean;
  /** The big box on the first visit, with its helper line; false is the one-row box under a conversation. */
  hero?: boolean;
  placeholder?: string;
}) {
  const canSend = !sending && value.trim().length > 0;

  function submit() {
    if (canSend) onSend(value);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // Enter while an input method is composing picks a character; it must not send.
    if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
    event.preventDefault();
    submit();
  }

  const send = (
    <button
      type="submit"
      disabled={!canSend}
      aria-label={sending ? "Thresh is replying" : "Send"}
      className="grid size-8 shrink-0 place-items-center border border-primary bg-primary text-primary-foreground transition-colors outline-none hover:border-[#ff7347] hover:bg-[#ff7347] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:cursor-not-allowed disabled:hover:border-primary disabled:hover:bg-primary"
    >
      {sending ? (
        <span aria-hidden="true" className="t-spin block size-3.5 rounded-full border-2 border-primary-foreground border-r-transparent" />
      ) : (
        <ArrowUpIcon className="size-4" strokeWidth={1.75} />
      )}
    </button>
  );
  const textarea = (
    <GrowingTextarea
      textareaRef={textareaRef}
      value={value}
      onChange={onChange}
      onKeyDown={onKeyDown}
      placeholder={placeholder}
      autoFocus={autoFocus}
      rows={hero ? 3 : 2}
      className={hero ? "px-4 pt-4 pb-1 text-[15px]" : "min-w-0 flex-1 py-1 text-[14.5px]"}
    />
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      aria-busy={sending || undefined}
      className={cn("border border-line-2 bg-card", hero ? "flex flex-col" : "mt-2 flex items-end gap-2 py-2 pr-2 pl-3.5", sending && !hero && "opacity-60")}
    >
      {textarea}
      {hero ? (
        <div className="flex items-center gap-3 border-t border-border py-2 pr-2 pl-4">
          <span className="font-mono text-[11px] text-dim">Enter to send · Shift+Enter for a new line</span>
          <span className="flex-1" />
          {send}
        </div>
      ) : (
        send
      )}
    </form>
  );
}

/** The text area both composers use: fits its height to the text, up to MAX_HEIGHT_PX. */
export function GrowingTextarea({
  textareaRef,
  value,
  onChange,
  onKeyDown,
  onSelect,
  placeholder,
  autoFocus,
  rows,
  className,
}: {
  rows: number;
  className: string;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
  /** The caret or selection moved (the side chat's menus follow the caret). */
  onSelect?: (event: SyntheticEvent<HTMLTextAreaElement>) => void;
  placeholder: string;
  autoFocus?: boolean;
}) {
  // Fit the height to the text whenever it changes, whoever changed it (typing, a chip, a send).
  useLayoutEffect(() => {
    const element = textareaRef.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT_PX)}px`;
  }, [textareaRef, value]);
  return (
    <textarea
      ref={textareaRef}
      value={value}
      rows={rows}
      maxLength={MAX_CHAT_TEXT}
      aria-label="Message Thresh"
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      onSelect={onSelect}
      className={cn("block w-full resize-none bg-transparent leading-normal text-foreground outline-none placeholder:text-dim", rows === 3 && "min-h-[84px]", className)}
    />
  );
}
