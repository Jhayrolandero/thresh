import { Suspense } from "react";
import Link from "next/link";
import { ChevronRightIcon, CircleAlertIcon, ListChecksIcon } from "lucide-react";

import { getServerTreasuryRules } from "@/features/rules/application/server-rules";
import { countRules, type RuleRow } from "@/features/rules/application/treasury-rules";
import { cn } from "@/lib/utils";

import type { TreasurySources } from "../../application/treasury-sources";
import type { SolanaNetwork } from "../../domain/solana-account";
import { SKEL } from "./tile-slot";

const CARD = "flex flex-col gap-3 rounded-[10px] border border-border bg-card px-[18px] py-4";
const SEGMENT: Record<string, string> = { broken: "bg-primary", close: "bg-foreground", ok: "bg-input", unknown: "bg-input" };

type StripProps = { address: string; network: SolanaNetwork; sources: TreasurySources };

/** HFDashboard's rules strip: broken / close / OK counts, a bar per rule, the two most urgent, "See all". */
export function RulesStrip(props: StripProps) {
  return (
    <Suspense fallback={<RulesStripSkeleton />}>
      <ResolvedStrip {...props} />
    </Suspense>
  );
}

function Header({ total, children }: { total?: number; children?: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-2.5">
      <ListChecksIcon className="size-4" strokeWidth={1.75} aria-hidden />
      <h2 className="font-bold">Rules</h2>
      {total !== undefined && <span className="rounded-full border border-input px-2 text-xs text-muted-foreground">{total}</span>}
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
      <section data-tile="rules" data-state="error" className={CARD}>
        <Header />
        <p className="text-[13px] text-muted-foreground">Couldn&apos;t load the rules.</p>
      </section>
    );
  }
  const query = network === "mainnet" ? "" : `?network=${network}`;
  if (!rules || rules.rows.length === 0) {
    return (
      <section data-tile="rules" data-state="empty" className={CARD}>
        <Header />
        <p className="text-[13px] text-muted-foreground">
          {rules ? "No rules yet. Add one on the Rules tab, in your own words." : "Not watched yet. Paste this address on the home page to pick rules and start watching."}
        </p>
      </section>
    );
  }
  const counts = countRules(rules.rows);
  const checked = rules.rows.filter((r) => r.result);
  const top = checked.slice(0, 2);
  return (
    <section data-tile="rules" data-state="ok" className={CARD}>
      <Header total={rules.rows.length}>
        <span className="ml-auto flex flex-wrap items-center gap-3.5 text-[13px]">
          <Count className="text-primary" dot="bg-primary" n={counts.broken} label="broken" />
          <Count dot="bg-foreground" n={counts.close} label="close" />
          <Count className="text-muted-foreground" dot="bg-dim" n={counts.ok} label="OK" />
          <Link
            href={`/t/${address}/rules${query}`}
            className="inline-flex h-[30px] items-center gap-1 rounded-md border border-input bg-secondary px-2.5 text-[13px] font-semibold hover:border-muted-foreground"
          >
            See all
            <ChevronRightIcon className="size-3.5" />
          </Link>
        </span>
      </Header>
      {checked.length > 0 && (
        <div className="grid gap-1" style={{ gridTemplateColumns: `repeat(${checked.length}, minmax(0, 1fr))` }} aria-hidden>
          {checked.map((r) => (
            <div key={r.id} className={cn("h-2 rounded-[2px]", SEGMENT[r.result!.status])} />
          ))}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {top.map((r) => (
          <TopRule key={r.id} row={r} />
        ))}
      </div>
    </section>
  );
}

function Count({ n, label, dot, className }: { n: number; label: string; dot: string; className?: string }) {
  return (
    <span className={cn("flex items-center gap-1.5", className)}>
      <span className={cn("size-2 shrink-0 rounded-[2px]", dot)} />
      {n} {label}
    </span>
  );
}

function TopRule({ row }: { row: RuleRow }) {
  const status = row.result!.status;
  const urgent = status === "broken" || status === "close";
  return (
    <span
      title={row.result!.detail}
      className={cn(
        "inline-flex h-[26px] items-center gap-1.5 rounded-full border px-2.5 text-[12.5px]",
        urgent ? "border-primary/35 bg-primary/12 text-primary" : "border-input text-muted-foreground",
      )}
    >
      <CircleAlertIcon className="size-[13px]" strokeWidth={1.75} aria-hidden />
      {row.text}
      <span className="font-mono text-[11px] opacity-80">· {row.result!.now}</span>
    </span>
  );
}

export function RulesStripSkeleton() {
  return (
    <section data-tile="rules" data-state="loading" aria-busy="true" className={CARD}>
      <Header />
      <div className={cn(SKEL, "h-2 w-full")} />
    </section>
  );
}
