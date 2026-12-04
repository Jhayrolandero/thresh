import { Suspense } from "react";
import { connection } from "next/server";

import { watchHref } from "@/features/agent/domain/onboarding";
import { brokenRuleCount, listWatchedTreasuries } from "@/features/rules/application/server-rules";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { SidebarTreasuryLink } from "./sidebar-treasury-link";

const NOTE = "px-2.5 py-2 text-[13px] leading-normal text-muted-foreground";

/** Two letters for the avatar square: the first letters of the label's first two words. */
export function initialsOf(label: string): string {
  const words = label.split(/\s+/).filter(Boolean);
  return (words.length > 1 ? words[0][0] + words[1][0] : label.slice(0, 2)).toUpperCase();
}

/** The sidebar's treasuries, from the database, newest first. Each broken-rule badge streams in on its own. */
export async function WatchedTreasuries() {
  await connection();
  let watched: WatchedTreasury[];
  try {
    watched = await listWatchedTreasuries();
  } catch {
    return <p className={NOTE}>Couldn&apos;t load your treasuries.</p>;
  }
  if (watched.length === 0) return <p className={NOTE}>Nothing watched yet. Paste an address to start.</p>;
  return (
    <ul className="flex flex-col gap-0.5" aria-label="Watched treasuries">
      {watched.map((t) => {
        const label = t.label ?? "Unnamed treasury";
        return (
          <li key={t.id}>
            <SidebarTreasuryLink href={watchHref(t)} address={t.address} network={t.network} label={label} initials={initialsOf(label)}>
              <Suspense fallback={null}>
                <BrokenBadge treasury={t} />
              </Suspense>
            </SidebarTreasuryLink>
          </li>
        );
      })}
    </ul>
  );
}

async function BrokenBadge({ treasury }: { treasury: WatchedTreasury }) {
  const broken = await brokenRuleCount(treasury).catch(() => 0);
  if (broken === 0) return null;
  return (
    <span
      className="inline-flex h-[18px] items-center rounded-full bg-primary px-1.5 text-[11px] font-bold text-primary-foreground"
      aria-label={`${broken} broken rule${broken === 1 ? "" : "s"}`}
    >
      {broken}
    </span>
  );
}

export function WatchedTreasuriesSkeleton() {
  return (
    <div className="flex flex-col gap-1.5 px-2.5 py-2" aria-busy="true">
      <div className="h-5 w-full rounded bg-secondary" />
    </div>
  );
}
