import { Suspense } from "react";
import Link from "next/link";
import { CircleAlertIcon, CircleCheckIcon, CircleDashedIcon } from "lucide-react";

import { getServerTreasuryRules } from "@/features/rules/application/server-rules";
import { countRules, type RuleRow } from "@/features/rules/application/treasury-rules";
import { watchIntervalMs, watchIntervalPhrase } from "@/features/watch/domain/watch-interval";
import { cn } from "@/lib/utils";

import type { TreasurySources } from "../../application/treasury-sources";
import type { SolanaNetwork } from "../../domain/solana-account";
import { CAPS, Stat } from "./tile-parts";
import { SKEL } from "./tile-slot";

const STRIP = "grid grid-cols-[repeat(auto-fit,minmax(min(260px,100%),1fr))] border border-border";
const CELL = "flex flex-col gap-2.5 border-border p-5 not-last:border-r";
const SEGMENT: Record<string, string> = { broken: "t-dbar-acc", close: "t-dbar-ink", ok: "bg-line-2", unknown: "bg-line-2" };

type StripProps = { address: string; network: SolanaNetwork; sources: TreasurySources };

/** The rules at a glance: how many are broken, close and fine, a bar with a segment per rule, and the two most urgent. */
export function RulesStrip(props: StripProps) {
  return (
    <Suspense fallback={<RulesStripSkeleton />}>
      <ResolvedStrip {...props} />
    </Suspense>
  );
}

function SeeAll({ href }: { href: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-1 font-mono text-[11px] tracking-[0.08em] text-muted-foreground hover:text-foreground">
      SEE ALL →
    </Link>
  );
}

function RulesCell({ children, href }: { children?: React.ReactNode; href?: string }) {
  return (
    <div className={CELL}>
      <div className="flex items-center gap-2.5">
        <span className={cn(CAPS, "text-foreground")}>Rules</span>
        <div className="flex-1" />
        {href && <SeeAll href={href} />}
      </div>
      {children}
    </div>
  );
}

async function ResolvedStrip({ address, network, sources }: StripProps) {
  let rules: Awaited<ReturnType<typeof getServerTreasuryRules>>;
  try {
    // Checked on the dashboard's own sources, so the strip and the tiles agree.
    rules = await getServerTreasuryRules({ address, network }, sources);
  } catch {
    return (
      <section data-tile="rules" data-state="error" className={STRIP}>
        <RulesCell>
          <p className="text-[13.5px] text-muted-foreground">Couldn&apos;t load the rules.</p>
        </RulesCell>
      </section>
    );
  }
  const query = network === "mainnet" ? "" : `?network=${network}`;
  const rulesHref = `/t/${address}/rules${query}`;
  if (!rules || rules.rows.length === 0) {
    return (
      <section data-tile="rules" data-state="empty" className={STRIP}>
        <RulesCell>
          <p className="text-[13.5px] text-muted-foreground">
            {rules ? "No rules yet. Add one on the Rules tab, in your own words." : "Not watched yet. Paste this address on the home page to pick rules and start watching."}
          </p>
        </RulesCell>
      </section>
    );
  }
  const counts = countRules(rules.rows);
  const checked = rules.rows.filter((r) => r.result);
  const top = checked.slice(0, 2);
  const pace = watchIntervalPhrase(watchIntervalMs(process.env.WATCH_INTERVAL_MS));
  const n = rules.rows.length;
  return (
    <section data-tile="rules" data-state="ok" className={STRIP}>
      <RulesCell href={rulesHref}>
        <p className="text-[13.5px] text-muted-foreground">
          {n} {n === 1 ? "rule" : "rules"}, checked {pace}.
        </p>
        {checked.length > 0 && (
          <div className="grid gap-[3px]" style={{ gridTemplateColumns: `repeat(${checked.length}, minmax(0, 1fr))` }} aria-hidden>
            {checked.map((r) => (
              <span key={r.id} className={cn("h-2", SEGMENT[r.result!.status])} />
            ))}
          </div>
        )}
        <div className="flex gap-6">
          <Stat label="Broken">
            <span className="font-mono text-[15px] text-accent-text">{counts.broken}</span>
          </Stat>
          <Stat label="Close">
            <span className="font-mono text-[15px]">{counts.close}</span>
          </Stat>
          <Stat label="OK">
            <span className="font-mono text-[15px]">{counts.ok}</span>
          </Stat>
        </div>
      </RulesCell>
      {top.map((r) => (
        <TopRule key={r.id} row={r} href={rulesHref} />
      ))}
    </section>
  );
}

const STATUS_LABEL: Record<string, string> = { broken: "Broken", close: "Close", ok: "OK", unknown: "Not checked" };

function TopRule({ row, href }: { row: RuleRow; href: string }) {
  const status = row.result!.status;
  const urgent = status === "broken" || status === "close";
  const Icon = status === "ok" ? CircleCheckIcon : status === "unknown" ? CircleDashedIcon : CircleAlertIcon;
  return (
    <Link href={href} title={row.result!.detail} className={cn(CELL, "transition-colors hover:bg-raise")}>
      <div className={cn("flex items-center gap-2", urgent ? "text-accent-text" : "text-muted-foreground")}>
        <Icon className="size-[13px] shrink-0" strokeWidth={1.75} aria-hidden />
        <span className={cn(CAPS, "text-inherit")}>{STATUS_LABEL[status] ?? status}</span>
      </div>
      <span className="text-[14.5px] font-medium">{row.text}</span>
      <span className="font-mono text-[13px] text-muted-foreground">{row.result!.now}</span>
    </Link>
  );
}

export function RulesStripSkeleton() {
  return (
    <section data-tile="rules" data-state="loading" aria-busy="true" className={STRIP}>
      <RulesCell>
        <div className={cn(SKEL, "h-2 w-full")} />
      </RulesCell>
    </section>
  );
}
