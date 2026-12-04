"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useSearchParams } from "next/navigation";

import { renameTreasuryAction } from "@/features/treasury/presentation/rename-action";
import { LABEL_MAX, parseLabel } from "@/features/treasury/domain/treasury-label";
import { parseNetwork } from "@/features/treasury/domain/network";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

const TITLE = "text-[22px] font-bold tracking-tight";

/**
 * The header title. Picks the label for the page's ?network= (layouts do not get search params);
 * a watched treasury's name is a button: click to edit in place, Enter saves, Esc (or leaving the
 * field) cancels. A treasury that is not watched has no name to edit.
 */
export function RenamableTitle({ address, labels }: { address: string; labels: Partial<Record<SolanaNetwork, string>> }) {
  const network = parseNetwork(useSearchParams().get("network") ?? undefined);
  const label = labels[network];
  if (!label) return <h1 className={TITLE}>Unnamed treasury</h1>;
  return <EditableName key={`${network}:${label}`} address={address} network={network} label={label} />;
}

function EditableName({ address, network, label }: { address: string; network: SolanaNetwork; label: string }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const input = useRef<HTMLInputElement>(null);
  /** Enter saves and unmounts the field: its blur must not count as a cancel. */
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

  if (!editing) {
    return (
      <h1 className={TITLE}>
        <button
          type="button"
          onClick={open}
          title="Click to rename"
          className="-mx-1.5 cursor-text rounded-md px-1.5 text-left outline-none hover:bg-secondary focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          {label}
        </button>
      </h1>
    );
  }
  return (
    <h1 className={TITLE}>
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
        onBlur={() => {
          if (!done.current && !saving) cancel();
        }}
        className="-mx-1.5 w-[min(28rem,80vw)] rounded-md border border-input bg-secondary px-1.5 text-[22px] font-bold tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      />
      {error && (
        <span role="alert" className="ml-2 text-[13px] font-normal tracking-normal text-muted-foreground">
          {error}
        </span>
      )}
    </h1>
  );
}
