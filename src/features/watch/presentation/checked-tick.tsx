"use client";

import { formatAge } from "@/features/treasury/domain/age";

import { useNow } from "./use-now";

/** "Checked 3m ago": when the watch loop last read this treasury (from its stored state, not the page load). */
export function CheckedTick({ at, className }: { at: number | null; className?: string }) {
  const now = useNow();
  if (at === null) return <span className={className}>The watch loop hasn&apos;t checked this treasury yet</span>;
  if (now === 0) return <span className={className}>&nbsp;</span>;
  const age = formatAge(at, now);
  return (
    <span className={className} data-last-checked="" title={new Date(at).toISOString()}>
      Checked {age === "now" ? "just now" : `${age} ago`}
    </span>
  );
}
