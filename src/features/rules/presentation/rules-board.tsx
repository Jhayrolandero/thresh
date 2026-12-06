"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { DatabaseIcon, MoreHorizontalIcon, PlusIcon } from "lucide-react";

import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { cn } from "@/lib/utils";

import type { RuleCounts, RuleRow } from "../application/treasury-rules";
import { FAMILIES, type Family } from "../domain/signals";
import { addRuleAction, compileRuleAction, deleteRuleAction, setRuleEnabledAction, type ActionResult } from "./actions";
import { AddRuleForm } from "./add-rule-form";
import { BTN_PRIMARY } from "./buttons";
import { CheckedAgo } from "./checked-ago";
import { shownVote, type DraftingView, type LocalVote } from "./vote-state";
import { draftVoteAction } from "@/features/vote-drafts/presentation/actions";
import { ProposalCard } from "@/features/vote-drafts/presentation/proposal-card";
import { SuggestionCard } from "@/features/vote-drafts/presentation/suggestion-card";
import { isSuggestion } from "@/features/vote-drafts/domain/vote-draft";
import { ClosenessBar, StatusPill } from "./rule-status";
import { CheckedTick } from "@/features/watch/presentation/checked-tick";
import { EditLockedNote } from "@/features/auth/presentation/edit-locked-note";

type StatusFilter = "all" | "broken" | "close" | "ok";
const STATUS_TABS: { id: StatusFilter; label: string }[] = [
  { id: "all", label: "All" },
  { id: "broken", label: "Broken" },
  { id: "close", label: "Close" },
  { id: "ok", label: "OK" },
];
const GRID = "grid grid-cols-[minmax(0,1.7fr)_106px_minmax(0,1fr)_132px_90px_36px] items-center gap-3.5";

export type { DraftingView } from "./vote-state";

export type BoardProps = {
  address: string;
  network: SolanaNetwork;
  rows: RuleRow[];
  counts: RuleCounts;
  checkedAt: number | null;
  drafting: DraftingView;
  /** When the watch loop last read this treasury (unix milliseconds); null before its first check. */
  lastTickAt: number | null;
  /** The watch loop's pace as copy, e.g. "every 5 minutes". */
  pace: string;
  /** The visitor may change this treasury (a member of its Squad): otherwise no Add, no row menu. */
  canEdit: boolean;
  loggedIn: boolean;
  /** Membership could not be read on chain: the note says so. */
  checkFailed?: boolean;
};

/**
 * The Rules board (MVP subset): status tabs with counts, a filter by family,
 * one row per rule with its live status, and "+ Add a rule" in the member's
 * own words. Rules are checked when the page opens, and by the watch loop at its pace.
 */
export function RulesBoard({ address, network, rows, counts, checkedAt, drafting, lastTickAt, pace, canEdit, loggedIn, checkFailed }: BoardProps) {
  const [status, setStatus] = useState<StatusFilter>("all");
  const [family, setFamily] = useState<Family | "all">("all");
  const [adding, setAdding] = useState(false);
  const target = { address, network };

  const shown = rows.filter(
    (r) => (status === "all" || r.result?.status === status) && (family === "all" || r.families.includes(family)),
  );
  const countOf = (id: StatusFilter) => (id === "all" ? counts.all : counts[id]);

  return (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-60 flex-1 flex-col gap-1">
          <h2 className="text-lg font-semibold tracking-[-0.01em]">Rules</h2>
          <p className="text-[13.5px] text-muted-foreground">Thresh checks every rule {pace}. Broken ones go to Telegram.</p>
        </div>
        {canEdit ? (
          <button type="button" className={BTN_PRIMARY} onClick={() => setAdding((a) => !a)} aria-expanded={adding}>
            <PlusIcon />
            Add a rule
          </button>
        ) : (
          <EditLockedNote loggedIn={loggedIn} checkFailed={checkFailed} />
        )}
      </div>
      <CheckedTick at={lastTickAt} className="-mt-3 font-mono text-xs text-dim" />

      {adding && canEdit && (
        <AddRuleForm
          compile={(text) => compileRuleAction({ ...target, text })}
          save={(text, check) => addRuleAction({ ...target, text, check })}
          onClose={() => setAdding(false)}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by status">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={status === tab.id}
              onClick={() => setStatus(tab.id)}
              className={cn(
                "h-8 border px-3 text-[13px] transition-colors",
                status === tab.id ? "border-foreground text-foreground" : "border-border text-muted-foreground hover:border-line-2 hover:text-foreground",
                tab.id === "broken" && counts.broken > 0 && status !== tab.id && "text-accent-text",
              )}
            >
              {tab.label} <span className="font-mono">{countOf(tab.id)}</span>
            </button>
          ))}
        </div>
        <label className="flex items-center gap-2 text-[13px] text-muted-foreground">
          Kind
          <select
            value={family}
            onChange={(e) => setFamily(e.target.value as Family | "all")}
            className="h-8 border border-border bg-card px-2.5 text-[13px] text-foreground"
          >
            <option value="all">All kinds</option>
            {FAMILIES.map((f) => (
              <option key={f} value={f}>
                {f}
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="overflow-x-auto border border-border" data-rules-table="">
        <div className="min-w-[880px]">
        <div className={cn(GRID, "border-b border-border px-4 py-[11px] font-mono text-[11px] tracking-[0.08em] text-dim uppercase")}>
          <span>Rule</span>
          <span>Status</span>
          <span>How close to the limit</span>
          <span>Now</span>
          <span>Checked</span>
          <span />
        </div>
        {shown.length === 0 ? (
          <p className="px-4 py-6 text-[13.5px] text-muted-foreground">
            {rows.length === 0 ? "No rules yet. Add one in your own words." : "No rules match these filters."}
          </p>
        ) : (
          <ul>
            {shown.map((row) => (
              <RuleRowView key={row.id} row={row} checkedAt={checkedAt} target={target} drafting={drafting} canEdit={canEdit} />
            ))}
          </ul>
        )}
        <p className="px-4 py-3 font-mono text-xs text-dim">
          Showing {shown.length} of {rows.length} · sorted by most urgent
        </p>
        </div>
      </div>
      <p className="flex items-center gap-1.5 text-[12.5px] text-dim">
        <DatabaseIcon className="size-3 shrink-0" strokeWidth={1.75} aria-hidden />
        {COINGECKO_ATTRIBUTION}
      </p>
    </div>
  );
}

function RuleRowView({
  row,
  checkedAt,
  target,
  drafting,
  canEdit,
}: {
  row: RuleRow;
  checkedAt: number | null;
  target: { address: string; network: SolanaNetwork };
  drafting: DraftingView;
  canEdit: boolean;
}) {
  const status = row.result?.status ?? "off";
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const [local, setLocal] = useState<LocalVote | null>(null);
  const vote = shownVote(local, drafting, row.id);
  const run = (action: () => Promise<ActionResult<null>>) =>
    start(async () => {
      setError(null);
      const result = await action();
      if (!result.ok) setError(result.error);
    });
  const draftVote = () =>
    start(async () => {
      setError(null);
      const result = await draftVoteAction({ ...target, ruleId: row.id });
      if (!result.ok) return setError(result.error);
      const outcome = result.data;
      if (outcome.status === "refused") return setError(outcome.reason);
      if (isSuggestion(outcome)) setLocal({ suggestion: outcome.suggestion, note: outcome.status === "already_open" ? "Thresh already suggests a vote for this rule." : undefined, openCreate: true, basis: drafting });
      else setLocal({ draft: outcome.draft, note: outcome.status === "already_open" ? "A vote for this rule is already open." : undefined, basis: drafting });
      // Bring the server's data up to date: from then on it decides what the row shows.
      router.refresh();
    });
  // Only a broken rule gets a vote; the menu says why drafting is unavailable where it is.
  const voteItem =
    status === "broken"
      ? drafting.available
        ? { onDraft: draftVote, disabledReason: vote ? ("suggestion" in vote ? "Thresh already suggests a vote for this rule." : "A vote for this rule is open.") : null }
        : { onDraft: null, disabledReason: drafting.reason }
      : null;

  return (
    <li
      data-rule-row=""
      data-rule-status={status}
      aria-busy={pending || undefined}
      className={cn(GRID, "border-b border-border px-4 py-3.5 transition-colors hover:bg-raise", status === "broken" && "bg-primary/5 hover:bg-primary/8", pending && "opacity-60")}
    >
      <div className="flex min-w-0 flex-col gap-0.5" title={row.preview ?? undefined}>
        <span className="truncate text-sm font-semibold" data-rule-text="">
          {row.text}
        </span>
        <span className="font-mono text-[11px] text-dim">
          {row.families.join(" · ") || "Rule"} · added by {row.addedBy === "you" ? "You" : "Thresh"}
        </span>
        {(error || (row.result?.status === "unknown" && row.result.detail)) && (
          <span className="text-xs text-dim" role={error ? "alert" : undefined}>
            {error ?? row.result?.detail}
          </span>
        )}
      </div>
      <StatusPill status={status} />
      <ClosenessBar status={status} ratio={row.result?.ratio ?? null} />
      <span className={cn("truncate font-mono text-[12.5px]", status === "broken" ? "text-accent-text" : "text-muted-foreground")} title={row.result?.detail}>
        {row.result?.now ?? "—"}
      </span>
      <span className="font-mono text-[11.5px] text-dim">{row.result && checkedAt ? <CheckedAgo at={checkedAt} /> : "—"}</span>
      {canEdit ? (
        <RowMenu
          enabled={row.enabled}
          label={row.text}
          onToggle={() => run(() => setRuleEnabledAction({ ...target, id: row.id, enabled: !row.enabled }))}
          onDelete={() => run(() => deleteRuleAction({ ...target, id: row.id }))}
          vote={voteItem}
        />
      ) : (
        <span />
      )}
      {vote && ("draft" in vote ? <ProposalCard draft={vote.draft} note={vote.note} rule={ruleOf(row)} className="col-span-full mt-1" /> : <SuggestionCard suggestion={vote.suggestion} note={vote.note} openCreate={vote.openCreate} rule={ruleOf(row)} className="col-span-full mt-1" />)}
    </li>
  );
}

/** The rule behind a card under it: its words, its reading now (none while it can't be read) and its limit when it is a share rule. */
function ruleOf(row: RuleRow) {
  return { text: row.text, now: row.result && row.result.status !== "unknown" ? row.result.now : null, share: row.share };
}

type VoteItem = { onDraft: (() => void) | null; disabledReason: string | null } | null;

function RowMenu({
  enabled,
  label,
  onToggle,
  onDelete,
  vote,
}: {
  enabled: boolean;
  label: string;
  onToggle: () => void;
  onDelete: () => void;
  vote: VoteItem;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const item = "w-full px-3 py-2 text-left text-[13px] transition-colors hover:bg-raise";
  return (
    <div ref={ref} className="relative justify-self-end">
      <button
        type="button"
        aria-label={`Actions for ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
        className="grid h-7 w-9 place-items-center border border-border text-muted-foreground transition-colors hover:border-line-2 hover:text-foreground"
      >
        <MoreHorizontalIcon className="size-4" />
      </button>
      {open && (
        <div role="menu" className={cn("absolute top-full right-0 z-10 mt-1 flex flex-col border border-line-2 bg-card py-1", vote ? "w-64" : "w-36")}>
          {vote && (
            <>
              <button
                type="button"
                role="menuitem"
                data-draft-vote=""
                disabled={!vote.onDraft || vote.disabledReason !== null}
                className={cn(item, "font-semibold disabled:cursor-not-allowed disabled:text-dim disabled:hover:bg-transparent")}
                onClick={() => (setOpen(false), vote.onDraft?.())}
              >
                Draft a vote
              </button>
              {vote.disabledReason && <p className="px-3 pb-2 text-xs leading-snug text-muted-foreground">{vote.disabledReason}</p>}
              <div className="my-1 h-px bg-border" />
            </>
          )}
          <button type="button" role="menuitem" className={item} onClick={() => (setOpen(false), onToggle())}>
            {enabled ? "Pause" : "Resume"}
          </button>
          <button type="button" role="menuitem" className={cn(item, "text-down")} onClick={() => (setOpen(false), onDelete())}>
            Delete
          </button>
        </div>
      )}
    </div>
  );
}
