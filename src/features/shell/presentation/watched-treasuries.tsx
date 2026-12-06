import { Suspense, type ReactNode } from "react";
import { connection } from "next/server";

import { canEditWatched, readServerSession } from "@/features/auth/application/server-auth";

import { watchHref } from "@/features/agent/domain/onboarding";
import { brokenRuleCount, listWatchedTreasuries } from "@/features/rules/application/server-rules";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { initialsOf } from "./initials";
import { SidebarTreasuryLink } from "./sidebar-treasury-link";

const NOTE = "px-3 py-2 text-[13px] leading-normal text-muted-foreground";

const HEADING = "font-mono text-[11px] font-normal tracking-[0.08em] text-dim uppercase";

/** A sidebar section heading; `actions` (the + and the sidebar toggle) sit on the same row, right-aligned. */
export function SidebarHeading({ children, className, actions }: { children: ReactNode; className?: string; actions?: ReactNode }) {
  if (!actions) return <h2 className={`px-3 pb-3 ${HEADING} ${className ?? ""}`}>{children}</h2>;
  return (
    <div className={`flex items-center gap-0.5 pr-1 pb-2 pl-3 ${className ?? ""}`}>
      <h2 className={`flex-1 ${HEADING}`}>{children}</h2>
      {actions}
    </div>
  );
}

/**
 * The sidebar's treasuries, from the database, newest first. Logged in: "Your treasuries" first
 * (watched treasuries whose Squad lists the wallet as a member, on chain, or the wallet itself),
 * then the rest. Each broken-rule badge streams in on its own.
 */
export async function WatchedTreasuries({ actions }: { actions?: ReactNode }) {
  await connection();
  let watched: WatchedTreasury[];
  try {
    watched = await listWatchedTreasuries();
  } catch {
    return (
      <>
        <SidebarHeading actions={actions}>Treasuries</SidebarHeading>
        <p className={NOTE}>Couldn&apos;t load your treasuries.</p>
      </>
    );
  }
  if (watched.length === 0) {
    return (
      <>
        <SidebarHeading actions={actions}>Treasuries</SidebarHeading>
        <p className={NOTE}>Nothing watched yet. Paste an address to start.</p>
      </>
    );
  }
  const session = await readServerSession();
  const wallet = session?.wallet ?? null;
  const mine = wallet ? await Promise.all(watched.map((t) => canEditWatched(wallet, t))) : watched.map(() => false);
  const yours = watched.filter((_, i) => mine[i]);
  const rest = watched.filter((_, i) => !mine[i]);
  return (
    <>
      {yours.length > 0 && (
        <>
          <SidebarHeading actions={actions}>Your treasuries</SidebarHeading>
          <TreasuryList label="Your treasuries" treasuries={yours} />
        </>
      )}
      {rest.length > 0 && (
        <>
          <SidebarHeading className={yours.length > 0 ? "pt-6" : undefined} actions={yours.length > 0 ? undefined : actions}>
            Treasuries
          </SidebarHeading>
          <TreasuryList label="Watched treasuries" treasuries={rest} />
        </>
      )}
    </>
  );
}

function TreasuryList({ label, treasuries }: { label: string; treasuries: WatchedTreasury[] }) {
  return (
    <ul className="flex flex-col gap-0.5" aria-label={label}>
      {treasuries.map((t) => {
        const name = t.label ?? "Unnamed treasury";
        return (
          <li key={t.id}>
            <SidebarTreasuryLink href={watchHref(t)} address={t.address} network={t.network} label={name} initials={initialsOf(name)}>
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
      className="inline-flex h-5 min-w-5 items-center justify-center gap-1 rounded-full border border-primary/45 bg-primary/10 px-1.5 text-[11px] text-accent-text"
      aria-label={`${broken} broken rule${broken === 1 ? "" : "s"}`}
    >
      <span className="size-1 rounded-full bg-primary" aria-hidden />
      {broken}
    </span>
  );
}

export function WatchedTreasuriesSkeleton() {
  return (
    <div className="flex flex-col gap-1.5 px-2.5 py-2" aria-busy="true">
      <div className="t-shimmer h-[38px] w-full" />
    </div>
  );
}
