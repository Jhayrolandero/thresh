"use client";

import { useEffect, useRef, useState, useTransition, type FocusEvent } from "react";
import { PencilIcon } from "lucide-react";

import { renameTreasuryAction } from "@/features/treasury/presentation/rename-action";
import { LABEL_MAX, parseLabel } from "@/features/treasury/domain/treasury-label";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

const TITLE = "text-[26px] leading-[1.15] font-semibold tracking-[-0.02em]";

/**
 * The header title of a watched treasury. The pencil edits the name in place: Enter or Save saves, Esc or
 * Cancel (or leaving the field) cancels. A treasury that is not watched has no name to edit.
 */
export function RenamableTitle({ address, network, label }: { address: string; network: SolanaNetwork; label: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  /** Saving unmounts the field: its blur must not count as a cancel. */
  const done = useRef(false);

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  const open = () => {
    done.current = false;
    setDraft(label);
    setError(null);
    setEditing(true);
  };
  const cancel = () => {
    done.current = true;
    setEditing(false);
    setError(null);
  };
  const save = () => {
    const next = parseLabel(draft);
    if (next === null) {
      setError("Use 1 to 60 characters.");
      return;
    }
    if (next === label) return cancel();
    startSaving(async () => {
      const result = await renameTreasuryAction({ address, network, label: next });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      done.current = true;
      setEditing(false);
    });
  };
  /** Focus moving to Save or Cancel stays inside the edit; leaving it cancels. */
  const onBlur = (event: FocusEvent<HTMLElement>) => {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    if (!done.current && !saving) cancel();
  };

  if (!editing) {
    return (
      <h1 className={`flex items-center gap-1.5 ${TITLE}`}>
        {label}
        <button
          type="button"
          onClick={open}
          title="Click to rename"
          aria-label="Rename this treasury"
          className="grid size-7 cursor-pointer place-items-center text-muted-foreground transition-colors hover:bg-raise hover:text-foreground"
        >
          <PencilIcon className="size-3.5" strokeWidth={1.75} aria-hidden />
        </button>
      </h1>
    );
  }
  return (
    <h1 className="text-[20px] font-semibold tracking-[-0.01em]">
      <span className="flex flex-wrap items-center gap-2" onBlur={onBlur}>
        <input
          ref={input}
          value={draft}
          maxLength={LABEL_MAX}
          disabled={saving}
          aria-label="Treasury name"
          aria-invalid={error !== null}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") save();
            if (event.key === "Escape") cancel();
          }}
          className="h-9 w-80 max-w-full border border-primary bg-card px-2.5 text-xl font-semibold tracking-[-0.01em] text-foreground outline-none"
        />
        <button
          type="button"
          onClick={save}
          disabled={saving}
          className="h-9 cursor-pointer border border-primary bg-primary px-3.5 text-[13px] font-semibold text-primary-foreground hover:border-[#ff7347] hover:bg-[#ff7347] disabled:opacity-70"
        >
          Save
        </button>
        <button
          type="button"
          onClick={cancel}
          className="h-9 cursor-pointer border border-border bg-card px-3 text-[13px] font-normal text-foreground hover:border-line-2 hover:bg-[#1c1c1c]"
        >
          Cancel
        </button>
        {error && (
          <span role="alert" className="text-[13px] font-normal tracking-normal text-muted-foreground">
            {error}
          </span>
        )}
      </span>
    </h1>
  );
}

/** A name that can't be edited here: a treasury not watched yet, or a visitor who isn't a member of its Squad. */
export function StaticTitle({ children }: { children: string }) {
  return <h1 className={TITLE}>{children}</h1>;
}
