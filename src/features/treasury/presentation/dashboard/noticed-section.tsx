import { ArrowUpRightIcon, CircleAlertIcon } from "lucide-react";
import Link from "next/link";
import { Suspense } from "react";

import { cn } from "@/lib/utils";

import type { NoticedData, NoticedPayment } from "../../application/dashboard-tiles";
import { AGENT_NAME } from "@/features/agent/domain/onboarding";
import type { AlertView } from "@/features/watch/domain/alert-view";
import { AlertTimeline } from "@/features/watch/presentation/alert-card";
import type { SolanaNetwork } from "../../domain/solana-account";
import { shortenAddress } from "../../domain/solana-address";
import type { TileResult } from "../../domain/tile-result";
import { approxUsd, formatAmount } from "./format";
import { Pill } from "./tile-header";
import { SKEL } from "./tile-slot";

const CARD = "border border-border bg-card px-5 py-[18px]";

/**
 * "What Thresh noticed": the latest alerts the watch loop made. Until it has made one (or when the
 * database can't be read), the latest payments out in the 30-day window, as plain facts from the transfer data.
 */
export function NoticedSection({
  result,
  alerts,
  address,
  network,
}: {
  result: Promise<TileResult<NoticedData>>;
  alerts: Promise<AlertView[] | null>;
  address: string;
  network: SolanaNetwork;
}) {
  return (
    <section className="flex min-w-0 flex-[999_1_520px] flex-col gap-3.5" aria-labelledby="noticed-title">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-60 flex-1 flex-col gap-1">
          <h2 id="noticed-title" className="text-lg font-semibold tracking-[-0.01em]">
            What {AGENT_NAME} noticed
          </h2>
          <p className="text-[13.5px] text-muted-foreground">Broken rules and big moves, newest first.</p>
        </div>
        <Link
          href={`/t/${address}/alerts${network === "mainnet" ? "" : `?network=${network}`}`}
          className="inline-flex items-center gap-1 font-mono text-[11px] tracking-[0.08em] text-muted-foreground hover:text-foreground"
        >
          VIEW ALERTS →
        </Link>
      </div>
      <Suspense fallback={<NoticedSkeleton />}>
        <ResolvedNoticed result={result} alerts={alerts} />
      </Suspense>
    </section>
  );
}

async function ResolvedNoticed({ result, alerts }: { result: Promise<TileResult<NoticedData>>; alerts: Promise<AlertView[] | null> }) {
  const latest = await alerts;
  if (latest && latest.length > 0) {
    return (
      <div data-tile="noticed" data-state="ok" data-source="alerts" className="flex flex-col">
        <AlertTimeline alerts={latest} />
      </div>
    );
  }
  const r = await result;
  if (r.status === "error") {
    return (
      <div data-tile="noticed" data-state="error" role="alert" className={cn(CARD, "flex items-start gap-2 text-[13px] text-muted-foreground")}>
        <CircleAlertIcon className="mt-0.5 size-3.5 shrink-0 text-destructive" aria-hidden />
        <span>Could not load the payments. {r.message}</span>
      </div>
    );
  }
  if (r.status === "unavailable") {
    return (
      <div data-tile="noticed" data-state="unavailable" className={cn(CARD, "text-[13px] text-muted-foreground")}>
        {r.reason}
      </div>
    );
  }
  const { payments, windowDays, truncated } = r.data;
  if (payments.length === 0) {
    return (
      <div data-tile="noticed" data-state="empty" className={cn(CARD, "text-[13px] text-muted-foreground")}>
        No payments out in the last {windowDays} days (SPL tokens only).
      </div>
    );
  }
  return (
    <div data-tile="noticed" data-state="ok" className="flex flex-col gap-3">
      <ol className="flex flex-col gap-3">
        {payments.map((p, i) => (
          <PaymentCard key={`${p.txHash}-${p.toAddress}-${p.tokenAddress}-${i}`} payment={p} />
        ))}
      </ol>
      {truncated && <p className="text-xs text-dim">Only the latest transfers were read, so we cannot say whether an address is new.</p>}
    </div>
  );
}

function PaymentCard({ payment: p }: { payment: NoticedPayment }) {
  const token = p.symbol ?? shortenAddress(p.tokenAddress);
  return (
    <li className={cn(CARD, "flex flex-col gap-2")}>
      <div className="flex items-center gap-2">
        <span className="inline-flex text-primary">
          <ArrowUpRightIcon className="size-3.5" strokeWidth={1.75} aria-hidden />
        </span>
        <span className="font-mono text-[11px] tracking-[0.08em] text-accent-text uppercase">Payment out</span>
        <span className="ml-auto font-mono text-[11px] text-dim">{p.age === "now" ? "just now" : `${p.age} ago`}</span>
      </div>
      <h3 className="text-[15.5px] leading-[1.35] font-semibold">
        {formatAmount(p.amount)} {token} went to <span className="font-mono" title={p.toAddress}>{shortenAddress(p.toAddress)}</span>.
      </h3>
      <p className="text-sm text-muted-foreground">
        {p.valueUsd !== null ? `${approxUsd(p.valueUsd, { capital: true })} at today's price. ` : "No price for this token. "}
        {p.firstToAddress === true && "First payment to this address in 30 days."}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Pill>CoinGecko · wallet transfers</Pill>
      </div>
    </li>
  );
}

function NoticedSkeleton() {
  return (
    <div data-tile="noticed" data-state="loading" aria-busy="true" className={cn(CARD, "flex h-[132px] flex-col gap-3")}>
      <div className={cn(SKEL, "h-3 w-24")} />
      <div className={cn(SKEL, "h-5 w-2/3")} />
      <div className={cn(SKEL, "h-4 w-1/2")} />
    </div>
  );
}
