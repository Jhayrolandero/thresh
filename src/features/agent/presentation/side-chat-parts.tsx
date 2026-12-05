"use client";

import { useState, type ReactNode } from "react";
import { CheckIcon, ChevronDownIcon, ClockIcon, CopyIcon, DatabaseIcon, RefreshCwIcon, TriangleAlertIcon, XIcon } from "lucide-react";

import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import type { OnboardStep } from "../domain/onboarding";
import { emphasizeNumbers, sourcesOf, userSegments } from "../domain/side-chat";
import { AgentAvatar } from "./agent-avatar";
import { formatSeconds } from "./onboard-steps-card";

const ENTER = "animate-in fade-in slide-in-from-bottom-1.5 duration-500 ease-out motion-reduce:animate-none";

/** An icon button of a row under an answer (HFSideChatWork: copy, regenerate). */
const GHOST_ICON =
  "grid size-7 cursor-pointer place-items-center rounded-md text-dim outline-none transition-colors hover:bg-raise hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring";

const BASE58_ADDRESS = /^@[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/**
 * The user's words (HFSideChat board): a rounded bubble, right-aligned. A leading /action is drawn in the accent
 * colour and mono (HFSideChatAction), @mentions in mono (an address shortened).
 */
export function UserBubble({ text }: { text: string }) {
  return (
    <div className={cn("flex flex-col items-end", ENTER)}>
      <p className="max-w-[85%] rounded-[12px_12px_4px_12px] border border-line-2 bg-raise px-3.5 py-2.5 text-sm leading-normal whitespace-pre-wrap [overflow-wrap:anywhere]">
        {userSegments(text).map((segment, index) => {
          if (segment.kind === "action") return <span key={index} className="font-mono text-accent-text">{segment.text}</span>;
          if (segment.kind === "mention") {
            return (
              <span key={index} className="font-mono text-[13px]" title={segment.text}>
                {BASE58_ADDRESS.test(segment.text) ? `@${shortenAddress(segment.text.slice(1))}` : segment.text}
              </span>
            );
          }
          return segment.text;
        })}
      </p>
    </div>
  );
}

/** Thresh's coin beside what hangs under it: the avatar, and a column 10px apart (HFSideChat's agent row). */
export function AgentRow({ children }: { children: ReactNode }) {
  return (
    <div className={cn("flex items-start gap-2.5", ENTER)}>
      <AgentAvatar size={24} className="mt-0.5 rounded-[7px]" />
      <div className="flex min-w-0 flex-1 flex-col gap-2.5 text-sm leading-[1.55]">{children}</div>
    </div>
  );
}

/** The answer's words, with the numbers in bold (and only the numbers the text has). */
export function AnswerText({ text }: { text: string }) {
  return (
    <p data-answer="" aria-live="polite" className="whitespace-pre-wrap [overflow-wrap:anywhere]">
      {emphasizeNumbers(text).map((part, index) => (part.bold ? <b key={index} className="font-bold">{part.text}</b> : part.text))}
    </p>
  );
}

/** "CoinGecko · wallet balances" under an answer, one per CoinGecko-backed tool that ran. */
export function SourceChips({ steps }: { steps: OnboardStep[] }) {
  const sources = sourcesOf(steps);
  if (sources.length === 0) return null;
  return (
    <div className="flex flex-wrap gap-1.5">
      {sources.map((source) => (
        <span key={source} className="inline-flex h-5 items-center gap-1.5 rounded-full border border-line-2 px-2 font-mono text-[11px] font-medium text-muted-foreground">
          <DatabaseIcon className="size-[11px]" strokeWidth={1.75} aria-hidden="true" />
          {source}
        </span>
      ))}
    </div>
  );
}

function StepRow({ step }: { step: OnboardStep }) {
  const running = step.status === "running";
  const failed = step.status === "failed";
  const arg = step.target ?? "";
  return (
    <div data-status={step.status} className="flex min-w-0 items-center gap-2 border-t border-border py-1.5 text-[12.5px]">
      {running ? (
        <span role="img" aria-label="running" className="t-spin block size-4 shrink-0 rounded-full border-2 border-primary border-r-transparent" />
      ) : (
        <span role="img" aria-label={failed ? "failed" : "done"} className="grid size-4 shrink-0 place-items-center rounded-full bg-primary/12 text-primary">
          {failed ? <TriangleAlertIcon className="size-2.5" strokeWidth={2.2} /> : <CheckIcon className="size-2.5" strokeWidth={2.4} />}
        </span>
      )}
      <span className="shrink-0 font-mono text-xs">{step.tool}</span>
      {arg && <span className="min-w-0 shrink truncate font-mono text-[11px] text-dim">{arg}</span>}
      <span className="ml-auto min-w-0 max-w-[45%] shrink-0 truncate font-mono text-[11.5px] text-muted-foreground" title={step.detail}>
        {step.detail ?? ""}
      </span>
      <span className="w-[34px] shrink-0 text-right font-mono text-[11px] text-dim">{running ? "" : formatSeconds(step.ms ?? 0)}</span>
    </div>
  );
}

/**
 * "Worked it out · 3 steps · 1.4s" (HFSideChatWork): each tool Thresh ran with its argument, result and time. Live while the
 * turn runs (the running step has a spinner), then the same card, collapsible. Open by default, as drawn.
 */
export function WorkCard({ steps, running, ms }: { steps: OnboardStep[]; running: boolean; ms: number }) {
  const [open, setOpen] = useState(true);
  const count = `${steps.length} ${steps.length === 1 ? "step" : "steps"}`;
  return (
    <section aria-label={running ? "Working" : "Worked it out"} className="rounded-lg border border-border bg-card px-3 pt-1 pb-1.5">
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)} className="flex w-full cursor-pointer items-center gap-2 py-1.5 text-left text-[12.5px] outline-none focus-visible:outline-2 focus-visible:outline-ring">
        <span className={cn("font-semibold", running && "t-shimtext")}>{running ? "Working it out" : "Worked it out"}</span>
        <span className="font-mono text-[11.5px] text-dim">
          {count} · {formatSeconds(ms)}
        </span>
        <ChevronDownIcon className={cn("ml-auto size-3.5 text-dim transition-transform", !open && "-rotate-90")} strokeWidth={1.75} aria-hidden="true" />
      </button>
      {open && steps.map((step) => <StepRow key={step.id} step={step} />)}
    </section>
  );
}

/** Copy and regenerate under a finished answer (HFSideChatWork). Regenerate asks the same question again in place of the answer (the saved one is replaced once the new one is saved). */
export function ActionRow({ answer, onRegenerate }: { answer: string; onRegenerate: (() => void) | null }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(answer);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard blocked (no permission, insecure page): nothing to say, the text is still on screen.
    }
  };
  return (
    <div className="-ml-1.5 flex items-center gap-0.5">
      <button type="button" onClick={copy} aria-label={copied ? "Copied" : "Copy the answer"} title={copied ? "Copied" : "Copy"} className={GHOST_ICON}>
        {copied ? <CheckIcon className="size-[13px]" strokeWidth={1.75} /> : <CopyIcon className="size-[13px]" strokeWidth={1.75} />}
      </button>
      {onRegenerate && (
        <button type="button" onClick={onRegenerate} aria-label="Regenerate the answer" title="Regenerate" className={GHOST_ICON}>
          <RefreshCwIcon className="size-[13px]" strokeWidth={1.75} />
        </button>
      )}
    </div>
  );
}

/** What went wrong, and Retry (the newest turn only). */
export function RunErrorCard({ message, onRetry }: { message: string; onRetry: (() => void) | null }) {
  return (
    <div role="alert" className={cn("flex flex-col gap-2.5 rounded-lg border border-primary/35 bg-primary/12 px-3.5 py-3", ENTER)}>
      <p className="m-0 text-sm">{message}</p>
      {onRetry && (
        <div className="flex gap-2">
          <button type="button" onClick={onRetry} className="inline-flex h-[30px] cursor-pointer items-center rounded-md border border-line-2 bg-card px-3 text-[13px] font-semibold outline-none transition-colors hover:border-dim focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
            Retry
          </button>
        </div>
      )}
    </div>
  );
}

/** What was typed while Thresh works: it goes out when it is done (the queued note). */
export function QueuedNoteChip({ text, onCancel }: { text: string; onCancel: () => void }) {
  return (
    <div className="flex items-center gap-2 rounded-full border border-line-2 bg-raise px-3 py-1.5 text-[12.5px]">
      <ClockIcon className="size-3.5 shrink-0 text-muted-foreground" strokeWidth={1.75} aria-hidden="true" />
      <span className="text-muted-foreground">Sends when I&apos;m done:</span>
      <span className="min-w-0 flex-1 truncate font-medium">{text}</span>
      <button type="button" aria-label="Cancel the queued note" onClick={onCancel} className="grid size-5 shrink-0 cursor-pointer place-items-center rounded-full text-dim outline-none hover:bg-card hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring">
        <XIcon className="size-3.5" strokeWidth={1.75} aria-hidden="true" />
      </button>
    </div>
  );
}
