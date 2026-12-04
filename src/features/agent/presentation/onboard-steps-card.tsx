"use client";

import { useState } from "react";
import { CheckIcon, ChevronDownIcon, CircleAlertIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { OnboardStep } from "../domain/onboarding";

const ENTER = "animate-in fade-in slide-in-from-bottom-1.5 duration-500 ease-out motion-reduce:animate-none";

export function formatSeconds(ms: number): string {
  return `${(ms / 1000).toFixed(1)}s`;
}

/** HFOnboard's "Reading your treasury" card: header with progress, one row per tool call. */
export function OnboardStepsCard({
  title,
  steps,
  elapsedMs,
  working,
}: {
  title: string;
  steps: OnboardStep[];
  elapsedMs: number;
  /** The agent is still going: between tool calls it is thinking, so show that instead of a still list. */
  working: boolean;
}) {
  const [open, setOpen] = useState(true);
  const done = steps.filter((s) => s.status !== "running").length;
  const thinking = working && !steps.some((s) => s.status === "running");

  return (
    <div className="rounded-[10px] border border-border bg-card px-3.5 py-1.5">
      <div className={cn("flex items-center gap-2 py-2", open && "border-b border-border")}>
        <span className={cn("text-[13px] font-semibold", working && "text-shimmer")}>{title}</span>
        <span className="font-mono text-xs text-dim tabular-nums">
          {done} of {Math.max(steps.length, 1)} · {formatSeconds(elapsedMs)}
        </span>
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          aria-label={open ? "Hide steps" : "Show steps"}
          className="-mr-1 ml-auto grid size-6 place-items-center rounded-md text-dim transition-colors hover:bg-secondary hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
        >
          <ChevronDownIcon className={cn("size-[15px] transition-transform", !open && "-rotate-90")} strokeWidth={1.75} />
        </button>
      </div>
      {open && (
        <ol aria-live="polite" className="flex flex-col">
          {steps.map((step) => (
            <StepRow key={step.id} step={step} />
          ))}
          {thinking && <ThinkingRow first={steps.length === 0} />}
        </ol>
      )}
    </div>
  );
}

function StepRow({ step }: { step: OnboardStep }) {
  const running = step.status === "running";
  return (
    <li data-status={step.status} className={cn("flex min-w-0 items-center gap-2.5 py-[7px] text-[13.5px]", ENTER)}>
      <StatusIcon status={step.status} />
      <span className={cn("shrink-0", running && "font-semibold text-foreground")}>{step.label}</span>
      {step.target && <span className="min-w-0 truncate font-mono text-xs text-muted-foreground">{step.target}</span>}
      <span className="shrink-0 font-mono text-[11px] text-dim tabular-nums">{running ? "…" : formatSeconds(step.ms ?? 0)}</span>
      <span className={cn("ml-auto shrink-0 pl-3 text-right font-mono text-xs", running ? "text-dim" : "text-muted-foreground")}>
        {step.detail}
      </span>
    </li>
  );
}

/** Shown while the model decides its next call: a spinner and a shimmer, no made-up step. */
function ThinkingRow({ first }: { first: boolean }) {
  return (
    <li data-pending="" className={cn("flex items-center gap-2.5 py-[7px] text-[13.5px] text-dim", ENTER)}>
      <StatusIcon status="running" />
      <span>{first ? "Reading your message" : "Thinking"}</span>
      <span
        aria-hidden="true"
        className="ml-auto h-2.5 w-24 rounded bg-[linear-gradient(90deg,#181B19_0,#232723_50%,#181B19_100%)] bg-[length:400px_100%] motion-safe:animate-[shimmer_1.4s_linear_infinite]"
      />
    </li>
  );
}

function StatusIcon({ status }: { status: OnboardStep["status"] }) {
  if (status === "running") {
    return (
      <span
        role="img"
        aria-label="running"
        className="block size-[18px] shrink-0 animate-spin rounded-full border-2 border-primary border-r-transparent [animation-duration:0.8s] motion-reduce:animate-none"
      />
    );
  }
  const Icon = status === "done" ? CheckIcon : CircleAlertIcon;
  return (
    <span role="img" aria-label={status} className="grid size-[18px] shrink-0 place-items-center rounded-full bg-primary/12">
      <Icon className="size-3 text-primary" strokeWidth={status === "done" ? 2.5 : 2} />
    </span>
  );
}
