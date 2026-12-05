"use client";

import { useState, useTransition } from "react";
import { ClockIcon } from "lucide-react";

import { cn } from "@/lib/utils";

import type { WatchRowView } from "../application/admin-views";
import { checkNowAction, clearLeaseAction, retryPostAction, type AdminActionResult } from "./actions";
import { CTA_BUTTON, ROW_BUTTON } from "./parts";

const FAILED = "That didn't work. Try again in a moment.";

/** One admin button's life: idle, pending, then the server's answer in words. */
export function useRunner() {
  const [pending, startTransition] = useTransition();
  const [result, setResult] = useState<AdminActionResult | null>(null);
  const run = (action: () => Promise<AdminActionResult>) => {
    setResult(null);
    startTransition(async () => {
      setResult(await action().catch((): AdminActionResult => ({ ok: false, error: FAILED })));
    });
  };
  return { pending, result, run };
}

export function Result({ result, className }: { result: AdminActionResult | null; className?: string }) {
  if (!result) return null;
  return (
    <span role={result.ok ? "status" : "alert"} data-admin-result={result.ok ? "ok" : "error"} className={cn("text-[12.5px]", result.ok ? "text-muted-foreground" : "text-accent-text", className)}>
      {result.ok ? result.message : result.error}
    </span>
  );
}

/** The Watch loop's header: the pace, and "Check now" for every treasury. */
export function WatchLoopHeader({ pace }: { pace: string }) {
  const { pending, result, run } = useRunner();
  return (
    <div className="flex flex-wrap items-center gap-3">
      <span className="inline-flex items-center gap-2 text-[13px] text-muted-foreground">
        <ClockIcon className="size-3.5" strokeWidth={1.75} aria-hidden />
        Pace: {pace}
      </span>
      <button type="button" disabled={pending} onClick={() => run(() => checkNowAction())} className={CTA_BUTTON} data-check-all="">
        {pending ? "Checking…" : "Check now"}
      </button>
      <Result result={result} className="basis-full text-right" />
    </div>
  );
}

/** The last cell of a Watch loop row: check just this treasury, and clear its lease when it is stuck. */
export function WatchRowActions({ row }: { row: WatchRowView }) {
  const check = useRunner();
  const clear = useRunner();
  const busy = check.pending || clear.pending;
  return (
    <div className="flex flex-col items-end gap-1 py-1.5">
      <div className="flex items-center gap-2">
        <button type="button" disabled={busy} onClick={() => check.run(() => checkNowAction({ address: row.address, network: row.network }))} className={ROW_BUTTON} data-check-row={row.address}>
          {check.pending ? "Checking…" : "Check now"}
        </button>
        {row.lease === "stuck" && (
          <button type="button" disabled={busy} onClick={() => clear.run(() => clearLeaseAction({ treasuryId: row.treasuryId }))} className={ROW_BUTTON}>
            {clear.pending ? "Clearing…" : "Clear lease"}
          </button>
        )}
      </div>
      <Result result={check.result ?? clear.result} className="max-w-72 text-right" />
    </div>
  );
}

/** "Retry" on a failed post that can be tried again. */
export function RetryButton({ alertId }: { alertId: string }) {
  const { pending, result, run } = useRunner();
  return (
    <div className="flex flex-col items-end gap-1 py-1.5">
      <button type="button" disabled={pending || result?.ok === true} onClick={() => run(() => retryPostAction({ alertId }))} className={ROW_BUTTON}>
        {pending ? "Retrying…" : "Retry"}
      </button>
      <Result result={result} className="max-w-64 text-right" />
    </div>
  );
}
