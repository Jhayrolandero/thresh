"use client";

import { useLayoutEffect, type KeyboardEvent, type RefObject } from "react";
import { ArrowUpIcon } from "lucide-react";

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
  placeholder = "Paste an address, e.g. 8sjM83a4…oEg4bUJ, and tell me what matters to your group",
}: {
  value: string;
  onChange: (value: string) => void;
  onSend: (text: string) => void;
  /** A reply is on its way: typing stays open, sending waits. */
  sending: boolean;
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  autoFocus?: boolean;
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

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      aria-busy={sending || undefined}
      className="rounded-[14px] border border-input bg-card px-3.5 pt-3.5 pb-2.5 shadow-[0_24px_60px_-12px_rgba(0,0,0,0.7),0_0_0_1px_#232723]"
    >
      <GrowingTextarea
        textareaRef={textareaRef}
        value={value}
        onChange={onChange}
        onKeyDown={onKeyDown}
        placeholder={placeholder}
        autoFocus={autoFocus}
      />
      <div className="mt-2 flex items-center gap-1.5">
        <span className="ml-1 text-xs text-dim">Enter to send · Shift+Enter for a new line</span>
        <button
          type="submit"
          disabled={!canSend}
          aria-label={sending ? "Thresh is replying" : "Send"}
          className="ml-auto grid size-[34px] place-items-center rounded-lg border border-primary bg-primary text-primary-foreground shadow-[0_8px_24px_-10px_rgba(255,122,26,0.7)] transition-colors outline-none hover:border-[#FF8C3A] hover:bg-[#FF8C3A] focus-visible:ring-3 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-40 disabled:shadow-none disabled:hover:border-primary disabled:hover:bg-primary"
        >
          {sending ? (
            <span
              aria-hidden="true"
              className="block size-3.5 animate-spin rounded-full border-2 border-primary-foreground border-r-transparent motion-reduce:animate-none"
            />
          ) : (
            <ArrowUpIcon className="size-[17px]" strokeWidth={2.2} />
          )}
        </button>
      </div>
    </form>
  );
}

function GrowingTextarea({
  textareaRef,
  value,
  onChange,
  onKeyDown,
  placeholder,
  autoFocus,
}: {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  value: string;
  onChange: (value: string) => void;
  onKeyDown: (event: KeyboardEvent<HTMLTextAreaElement>) => void;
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
      rows={2}
      maxLength={MAX_CHAT_TEXT}
      aria-label="Message Thresh"
      placeholder={placeholder}
      autoComplete="off"
      spellCheck={false}
      autoFocus={autoFocus}
      onChange={(event) => onChange(event.target.value)}
      onKeyDown={onKeyDown}
      className="block min-h-16 w-full resize-none bg-transparent text-[15px] leading-normal outline-none placeholder:text-dim"
    />
  );
}
