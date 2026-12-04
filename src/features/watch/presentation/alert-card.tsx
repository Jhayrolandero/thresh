"use client";

import Link from "next/link";
import { ArrowUpRightIcon, CheckIcon, CircleAlertIcon, ClipboardCheckIcon, SparkleIcon, TrendingUpIcon, type LucideIcon } from "lucide-react";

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

const SMALL_BUTTON = "inline-flex h-[30px] items-center justify-center gap-1.5 border px-2.5 text-[13px] font-medium whitespace-nowrap transition-colors [&_svg]:size-[13px]";

/** The home chat with "Why: <title>" in its box: the member sends it (or edits it first). */
export const askWhyHref = (title: string): string => `/?ask=${encodeURIComponent(`Why: ${title}`)}`;

/** A card per alert, newest first: the kind in caps with its icon, "New" while it is fresh, the time, the title, the detail, the source and the actions. */
export function AlertTimeline({ alerts }: { alerts: AlertView[] }) {
  const now = useNow();
  return (
    <ol className="flex flex-col gap-3" data-alert-list="">
      {alerts.map((alert) => (
        <AlertItem key={alert.id} alert={alert} now={now} />
      ))}
    </ol>
  );
}

function AlertItem({ alert, now }: { alert: AlertView; now: number }) {
  const Icon = ICONS[alert.kind];
  const fresh = now !== 0 && isNewAlert(alert.createdAt, now);
  return (
    <li
      className={cn("flex flex-col gap-2 border bg-card px-5 py-[18px] transition-colors hover:border-line-2", "border-border")}
      data-alert-card=""
      data-alert-kind={alert.kind}
      data-alert-new={fresh ? "" : undefined}
    >
      <div className="flex items-center gap-2">
        <span className={cn("inline-flex", fresh ? "text-primary" : "text-dim")}>
          <Icon className="size-3.5" strokeWidth={1.75} aria-hidden />
        </span>
        <span className={cn("font-mono text-[11px] tracking-[0.08em] uppercase", fresh ? "text-accent-text" : "text-dim")}>{ALERT_KIND_LABEL[alert.kind]}</span>
        {fresh && <span className="inline-flex h-[18px] items-center rounded-full bg-primary px-[7px] text-[10.5px] font-semibold text-primary-foreground">New</span>}
        <span className="ml-auto font-mono text-[11px] text-dim">{now === 0 ? null : agoText(alert.createdAt, now)}</span>
      </div>
      <h3 className="text-[15.5px] leading-[1.35] font-semibold [overflow-wrap:anywhere]">{alert.title}</h3>
      <p className="text-sm text-muted-foreground">{alert.body}</p>
      {alert.voteNote && <p className="text-[12.5px] text-dim">No vote drafted: {alert.voteNote}</p>}
      <div className="flex flex-wrap items-center gap-2">
        <Pill>{alert.source}</Pill>
        <div className="flex-1" />
        {alert.voteUrl && (
          <a href={alert.voteUrl} target="_blank" rel="noreferrer" data-review-vote="" className={cn(BTN_PRIMARY, SMALL_BUTTON)}>
            <ClipboardCheckIcon aria-hidden />
            Review draft vote
          </a>
        )}
        {alert.voteUrl && alert.voteWarning && (
          <span data-vote-warning="" className="text-[12.5px] font-semibold text-accent-text">
            {alert.voteWarning}
          </span>
        )}
        <Link
          href={askWhyHref(alert.title)}
          data-ask-why=""
          className={cn(SMALL_BUTTON, "border-transparent text-muted-foreground hover:bg-raise hover:text-foreground")}
        >
          <SparkleIcon aria-hidden />
          Ask why
        </Link>
      </div>
    </li>
  );
}
