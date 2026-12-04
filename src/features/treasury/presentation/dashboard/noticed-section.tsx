import { ArrowUpRightIcon, ChevronRightIcon, CircleAlertIcon, DatabaseIcon } from "lucide-react";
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

const CARD = "rounded-[10px] border border-border bg-card px-[18px] py-4";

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
    <section className="flex flex-col" aria-labelledby="noticed-title">
      <h2 id="noticed-title" className="mb-3.5 text-base font-bold">
        What {AGENT_NAME} noticed
      </h2>
      <Suspense fallback={<NoticedSkeleton />}>
        <ResolvedNoticed result={result} alerts={alerts} address={address} network={network} />
      </Suspense>
    </section>
  );
}

async function ResolvedNoticed({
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
  const latest = await alerts;
  if (latest && latest.length > 0) {
    return (
      <div data-tile="noticed" data-state="ok" data-source="alerts" className="flex flex-col">
        <AlertTimeline alerts={latest} />
        <Link
          href={`/t/${address}/alerts${network === "mainnet" ? "" : `?network=${network}`}`}
          className="inline-flex items-center gap-1 self-start text-[13px] font-semibold text-muted-foreground hover:text-foreground"
        >
          See all alerts
          <ChevronRightIcon className="size-3.5" aria-hidden />
        </Link>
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
    <div data-tile="noticed" data-state="ok" className="flex flex-col">
      <ol className="flex flex-col">
        {payments.map((p, i) => (
          <PaymentRow key={`${p.txHash}-${p.toAddress}-${p.tokenAddress}-${i}`} payment={p} last={i === payments.length - 1} />
        ))}
      </ol>
      {truncated && (
        <p className="text-xs text-dim">Only the latest transfers were read, so we cannot say whether an address is new.</p>
      )}
    </div>
  );
}

function PaymentRow({ payment: p, last }: { payment: NoticedPayment; last: boolean }) {
  const token = p.symbol ?? shortenAddress(p.tokenAddress);
  return (
    <li className="flex items-stretch gap-4">
      <div className="flex w-7 shrink-0 flex-col items-center">
        <span className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground">
          <ArrowUpRightIcon className="size-[15px]" strokeWidth={1.75} aria-hidden />
        </span>
        {!last && <div className="mt-1.5 w-px flex-1 bg-border" />}
      </div>
      <div className={cn(CARD, "mb-3.5 flex flex-1 flex-col gap-2 border-primary/35")}>
        <div className="flex items-center gap-2">
          <span className="font-mono text-[11px] tracking-[0.06em] text-primary uppercase">Payment out</span>
          <span className="ml-auto font-mono text-xs text-dim">{p.age === "now" ? "just now" : `${p.age} ago`}</span>
        </div>
        <span className="text-base leading-snug font-bold">
          {formatAmount(p.amount)} {token} went to <span className="font-mono" title={p.toAddress}>{shortenAddress(p.toAddress)}</span>.
        </span>
        <span className="leading-normal text-muted-foreground">
          {p.valueUsd !== null ? `${approxUsd(p.valueUsd, { capital: true })} at today's price. ` : "No price for this token. "}
          {p.firstToAddress === true && "First payment to this address in 30 days."}
        </span>
        <div className="flex flex-wrap items-center gap-1.5">
          <Pill>
            <DatabaseIcon className="size-[11px]" aria-hidden />
            CoinGecko · wallet transfers
          </Pill>
        </div>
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
