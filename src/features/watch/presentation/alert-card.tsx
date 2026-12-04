"use client";

import Link from "next/link";
import { ArrowUpRightIcon, CheckIcon, CircleAlertIcon, ClipboardCheckIcon, DatabaseIcon, SparklesIcon, TrendingUpIcon, type LucideIcon } from "lucide-react";

import { cn } from "@/lib/utils";
import { BTN_PRIMARY } from "@/features/rules/presentation/buttons";
import { Pill } from "@/features/treasury/presentation/dashboard/tile-header";

import { ALERT_KIND_LABEL, isNewAlert, type AlertKind } from "../domain/alert";
import type { AlertView } from "../domain/alert-view";
import { agoText } from "../domain/ago";
import { useNow } from "./use-now";

const ICONS: Record<AlertKind, LucideIcon> = {
  payment_out: ArrowUpRightIcon,
  price_move: TrendingUpIcon,
  rule_broken: CircleAlertIcon,
  rule_recovered: CheckIcon,
};

const SMALL_BUTTON = "inline-flex h-[30px] items-center justify-center gap-2 rounded-md border px-2.5 text-[13px] font-semibold whitespace-nowrap transition-colors [&_svg]:size-3.5";

/** The home chat with "Why: <title>" in its box: the member sends it (or edits it first). */
export const askWhyHref = (title: string): string => `/?ask=${encodeURIComponent(`Why: ${title}`)}`;

/** HFAlerts' timeline: a card per alert, newest first, an icon on a rail at its left. */
export function AlertTimeline({ alerts }: { alerts: AlertView[] }) {
  const now = useNow();
  return (
    <ol className="flex flex-col" data-alert-list="">
      {alerts.map((alert, i) => (
        <AlertItem key={alert.id} alert={alert} now={now} last={i === alerts.length - 1} />
      ))}
    </ol>
  );
}

function AlertItem({ alert, now, last }: { alert: AlertView; now: number; last: boolean }) {
  const Icon = ICONS[alert.kind];
  const fresh = now !== 0 && isNewAlert(alert.createdAt, now);
  return (
    <li className="flex items-stretch gap-4" data-alert-card="" data-alert-kind={alert.kind} data-alert-new={fresh ? "" : undefined}>
      <div className="flex w-7 shrink-0 flex-col items-center">
        <span
          className={cn(
            "grid size-7 place-items-center rounded-lg",
            fresh ? "bg-primary text-primary-foreground" : "border border-input bg-secondary text-muted-foreground",
          )}
        >
          <Icon className="size-[15px]" strokeWidth={1.75} aria-hidden />
        </span>
        {!last && <div className="mt-1.5 w-px flex-1 bg-border" />}
      </div>
      <div className={cn("mb-3.5 flex min-w-0 flex-1 flex-col gap-2 rounded-[10px] border bg-card px-[18px] py-4", fresh ? "border-primary/35" : "border-border")}>
        <div className="flex items-center gap-2">
          <span className={cn("font-mono text-[11px] tracking-[0.06em] uppercase", fresh ? "text-primary" : "text-dim")}>{ALERT_KIND_LABEL[alert.kind]}</span>
          {fresh && <span className="inline-flex h-[18px] items-center rounded-full bg-primary px-2 text-[10.5px] font-bold text-primary-foreground">New</span>}
          <span className="ml-auto font-mono text-xs text-dim">{now === 0 ? null : agoText(alert.createdAt, now)}</span>
        </div>
        <span className="text-base leading-snug font-bold [overflow-wrap:anywhere]">{alert.title}</span>
        <span className="leading-normal text-muted-foreground">{alert.body}</span>
        {alert.voteNote && <span className="text-[13px] leading-normal text-dim">No vote drafted: {alert.voteNote}</span>}
        <div className="flex flex-wrap items-center gap-1.5">
          <Pill>
            <DatabaseIcon className="size-[11px]" aria-hidden />
            {alert.source}
          </Pill>
        </div>
        <div className="mt-1 flex flex-wrap items-center gap-2">
          {alert.voteUrl && (
            <a href={alert.voteUrl} target="_blank" rel="noreferrer" data-review-vote="" className={cn(BTN_PRIMARY, SMALL_BUTTON, "h-[30px] px-2.5 text-[13px]")}>
              <ClipboardCheckIcon />
              Review draft vote
            </a>
          )}
          {alert.voteUrl && alert.voteWarning && (
            <span data-vote-warning="" className="text-[12.5px] font-semibold text-primary">
              {alert.voteWarning}
            </span>
          )}
          <Link
            href={askWhyHref(alert.title)}
            data-ask-why=""
            className={cn(SMALL_BUTTON, "border-transparent text-muted-foreground hover:bg-secondary hover:text-foreground")}
          >
            <SparklesIcon />
            Ask why
          </Link>
        </div>
      </div>
    </li>
  );
}
