"use client";

import { useState, useTransition, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { CheckIcon, EyeIcon } from "lucide-react";

import { DitherArt } from "@/common/dither/dither-art";
import { PublishPricesAsOf } from "@/features/shell/presentation/shell-state";
import { publicTreasuryName } from "@/features/treasury/domain/public-treasuries";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { useTreasuryStatus } from "@/features/treasury/presentation/use-treasury-status";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { cn } from "@/lib/utils";

import type { Allocation, OnboardRules, RuleCard } from "../application/onboarding-rules";
import { formatPct } from "../domain/format";
import { ensureGuest } from "@/features/auth/presentation/ensure-guest";
import { startWatchingAction } from "./actions";
import { BTN_PRIMARY } from "./buttons";

const ENTER = "animate-in fade-in slide-in-from-bottom-1.5 duration-500 ease-out motion-reduce:animate-none";
const BADGE = "inline-flex h-[18px] items-center rounded-full border px-2 text-[11px] font-medium whitespace-nowrap";

export type WatchRequest = {
  address: string;
  network: SolanaNetwork;
  kind: "wallet" | "squads_vault";
  multisigAddress: string | null;
};

/**
 * HFOnboard's "Keep the rules you want": the allocation bar, one card per rule
 * (tick to keep), and "Start watching with N rules", which saves the treasury
 * and the ticked rules and opens its page. `actions` sit after the button.
 */
export function RulePicker({ rules, watch, actions }: { rules: Extract<OnboardRules, { status: "ok" }>; watch: WatchRequest; actions: ReactNode }) {
  const router = useRouter();
  const selectable = rules.cards.filter((c) => c.check !== null);
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(selectable.map((c) => c.key)));
  const [error, setError] = useState<string | null>(null);
  const [saving, startSaving] = useTransition();
  const count = ticked.size;

  const toggle = (key: string) =>
    setTicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });

  const start = () =>
    startSaving(async () => {
      setError(null);
      const chosen = selectable.filter((c) => ticked.has(c.key)).map((c) => ({ text: c.text, check: c.check, addedBy: c.addedBy }));
      await ensureGuest();
      const result = await startWatchingAction({ ...watch, rules: chosen });
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.push(result.data.href);
    });

  return (
    <div className={cn("flex flex-col gap-3.5", ENTER)} data-rule-picker="">
      <PublishPricesAsOf at={rules.fetchedAt} />
      {rules.allocation && <ResultCard allocation={rules.allocation} watch={watch} />}
      <div className="flex flex-col gap-2">
        <span className="font-mono text-[11px] tracking-[0.08em] text-dim uppercase">Rules Thresh suggests</span>
        <ul className="flex flex-col gap-2" aria-label="Suggested rules">
          {rules.cards.map((card) => (
            <RuleCardRow key={card.key} card={card} on={ticked.has(card.key)} onToggle={() => toggle(card.key)} />
          ))}
        </ul>
      </div>
      <div className="flex flex-wrap gap-2">
        <button type="button" className={BTN_PRIMARY} onClick={start} disabled={count === 0 || saving} aria-busy={saving || undefined}>
          <EyeIcon strokeWidth={1.75} />
          {saving ? "Saving…" : `Start watching with ${count} rule${count === 1 ? "" : "s"}`}
        </button>
        {actions}
      </div>
      {error && (
        <p role="alert" className="text-[13px] text-muted-foreground">
          {error}
        </p>
      )}
      <p className="text-xs text-dim">{COINGECKO_ATTRIBUTION} · wallet balances, transfers</p>
    </div>
  );
}

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 });

/** The check's result: name and address, value, coins, Squads threshold (once it is read) and stablecoin share, then the allocation bar. */
function ResultCard({ allocation, watch }: { allocation: Allocation; watch: WatchRequest }) {
  const squads = useTreasuryStatus(watch.address, watch.network)?.squads;
  const name = publicTreasuryName(watch.address);
  const stats: [string, string][] = [
    ["Value", usd.format(allocation.totalValueUsd)],
    ["Coins", String(allocation.coinCount)],
    ...(squads ? ([["Squads", `${squads.threshold} of ${squads.of}`]] as [string, string][]) : []),
    ["Stablecoins", formatPct(allocation.stableSharePct)],
  ];
  const pyth = name === "Pyth operations";
  return (
    <section
      data-result-card=""
      style={{ background: `radial-gradient(ellipse 80% 70% at 100% 0%, ${pyth ? "rgba(45,140,130,0.22)" : "rgba(255,90,38,0.16)"}, rgba(10,10,10,0) 70%), var(--card)` }}
      className="relative flex flex-col gap-3.5 overflow-hidden border border-border p-[18px]"
    >
      <DitherArt variant={pyth ? "orb" : "diamond"} tone={pyth ? "teal" : "warm"} className="absolute -top-3.5 -right-3.5 size-[90px]" />
      <div className="relative flex items-baseline gap-2.5">
        <span className="font-mono text-[11px] tracking-[0.08em] text-foreground uppercase">Result</span>
        <span className="text-[13px] text-muted-foreground">
          {name ? `${name} · ` : ""}
          {shortenAddress(watch.address)}
          {watch.network === "devnet" ? " · devnet" : ""}
        </span>
      </div>
      <div className="relative flex flex-wrap gap-7">
        {stats.map(([label, value]) => (
          <div key={label} className="flex flex-col items-start gap-1">
            <span className="font-mono text-[11px] tracking-[0.08em] text-dim uppercase">{label}</span>
            <span className="font-mono text-[15px] text-foreground">{value}</span>
          </div>
        ))}
      </div>
      <AllocationBar allocation={allocation} />
    </section>
  );
}

function AllocationBar({ allocation }: { allocation: Allocation }) {
  const bars = ["t-dbar-acc", "t-dbar-ink"];
  const swatches = ["bg-primary", "bg-foreground"];
  const label = [...allocation.slices.map((s) => `${s.symbol} ${formatPct(s.sharePct)}`), allocation.restCount > 0 ? `${allocation.restCount} more ${formatPct(allocation.restPct)}` : null]
    .filter(Boolean)
    .join(", ");
  return (
    <div className="flex flex-col gap-3.5" data-allocation="">
      <div role="img" aria-label={label} className="flex h-7 gap-[3px]">
        {allocation.slices.map((s, i) => (
          <span key={s.symbol} className={cn(bars[i] ?? "bg-line-2", i >= bars.length && "min-w-1")} style={{ width: `${s.sharePct}%` }} />
        ))}
        {allocation.restPct > 0 && <span className="min-w-1 bg-line-2" style={{ width: `${allocation.restPct}%` }} />}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs">
        {allocation.slices.map((s, i) => (
          <span key={s.symbol} className="flex items-center gap-1.5">
            <span className={cn("size-2", swatches[i] ?? "bg-line-2")} />
            {s.symbol} <span className="text-muted-foreground">{formatPct(s.sharePct)}</span>
          </span>
        ))}
        {allocation.restCount > 0 && (
          <span className="ml-auto text-dim">
            +{allocation.restCount} more · {formatPct(allocation.restPct)}
          </span>
        )}
      </div>
    </div>
  );
}

function RuleCardRow({ card, on, onToggle }: { card: RuleCard; on: boolean; onToggle: () => void }) {
  const can = card.check !== null;
  const ticked = can && on;
  return (
    <li
      data-rule-card=""
      data-from-message={card.fromMessage || undefined}
      className={cn("flex items-start gap-3 border px-3.5 py-3", ticked ? "border-primary/35 bg-primary/5" : "border-border bg-card")}
    >
      <button
        type="button"
        role="checkbox"
        aria-checked={ticked}
        aria-label={card.text}
        disabled={!can}
        onClick={onToggle}
        className={cn(
          "mt-0.5 grid size-[18px] shrink-0 cursor-pointer place-items-center border-[1.5px] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-40",
          ticked ? "border-primary bg-primary" : "border-line-2",
        )}
      >
        {ticked && <CheckIcon className="size-3 text-primary-foreground" strokeWidth={3} />}
      </button>
      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-semibold">{card.text}</span>
          {card.result?.status === "broken" && <span className={cn(BADGE, "border-primary bg-primary font-semibold text-primary-foreground")}>Broken now</span>}
          {card.fromMessage && <span className={cn(BADGE, "border-primary/45 bg-primary/10 text-accent-text")}>from your message</span>}
        </span>
        <span className="text-[13px] text-muted-foreground">{card.reason ?? card.result?.detail}</span>
        {card.preview && <span className="text-xs text-dim">{card.preview}</span>}
        {card.note && <span className="text-xs text-dim">{card.note}</span>}
      </div>
    </li>
  );
}
