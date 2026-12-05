"use client";

import { useState } from "react";
import { EyeIcon } from "lucide-react";

import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { cn } from "@/lib/utils";

import { pickedSquad, squadKey, type ChatSquad, type SquadPick } from "../domain/member-squads";

const ENTER = "animate-in fade-in slide-in-from-bottom-1.5 duration-500 ease-out motion-reduce:animate-none";
const MONO_LABEL = "font-mono text-[11px] tracking-[0.08em] text-dim uppercase";
const compactUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });

/**
 * The canvas's "your Squads" cards (Main-squads): one card per Squad the wallet is a member of,
 * the first one picked. A card only selects; "Check this Squad" sends its multisig address, exactly
 * as if the user had pasted it (same checks, rule suggestions and Watch button), on the card's own
 * network (the same address can exist on both); "Paste an address instead" goes back to the composer.
 */
export function MemberSquadCards({ squads, onCheck, onPasteInstead }: { squads: ChatSquad[]; onCheck: (squad: SquadPick) => void; onPasteInstead: () => void }) {
  const [pickedKey, setPickedKey] = useState<string | null>(null);
  const picked = pickedSquad(squads, pickedKey);
  const priced = squads.some((s) => s.holdings.status === "ok");
  return (
    <div className={cn("flex flex-col gap-4", ENTER)} data-member-squads="">
      <div role="radiogroup" aria-label="Your Squads" className="grid grid-cols-[repeat(auto-fill,minmax(min(200px,100%),1fr))] gap-3">
        {squads.map((squad) => (
          <SquadCard key={`${squad.network}:${squad.multisig}`} squad={squad} checked={picked !== null && squadKey(picked) === squadKey(squad)} onPick={() => setPickedKey(squadKey(squad))} />
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!picked}
          onClick={() => picked && onCheck({ network: picked.network, multisig: picked.multisig })}
          className="inline-flex h-[38px] cursor-pointer items-center gap-2 border border-primary bg-primary px-4 text-sm font-semibold text-primary-foreground hover:border-[#ff7347] hover:bg-[#ff7347] disabled:opacity-70 [&_svg]:size-4"
        >
          <EyeIcon strokeWidth={1.75} />
          Check this Squad
        </button>
        <button
          type="button"
          onClick={onPasteInstead}
          className="inline-flex h-[38px] cursor-pointer items-center border border-transparent bg-transparent px-3.5 text-sm font-medium text-muted-foreground hover:bg-raise hover:text-foreground"
        >
          Paste an address instead
        </button>
      </div>
      {priced && <p className="text-xs text-dim">{COINGECKO_ATTRIBUTION} · wallet balances</p>}
    </div>
  );
}

function SquadCard({ squad, checked, onPick }: { squad: ChatSquad; checked: boolean; onPick: () => void }) {
  const name = squad.label ?? `Squad ${shortenAddress(squad.multisig)}`;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={checked}
      aria-label={name}
      data-multisig={squad.multisig}
      data-network={squad.network}
      onClick={onPick}
      className={cn(
        "relative flex cursor-pointer flex-col gap-3.5 overflow-hidden border bg-card p-4 text-left text-foreground",
        checked ? "border-primary shadow-[inset_0_0_0_1px_var(--primary)]" : "border-border hover:border-line-2",
      )}
    >
      <span className="flex items-center gap-2.5">
        <span className="t-avatar block size-8 shrink-0 border border-primary/45" aria-hidden />
        <span className="flex min-w-0 flex-col">
          <span className="line-clamp-2 font-semibold break-words">
            {squad.label ?? (
              <>
                Squad <span className="whitespace-nowrap">{shortenAddress(squad.multisig)}</span>
              </>
            )}
          </span>
          <span className="font-mono text-[11.5px] text-dim">
            {shortenAddress(squad.vault)} · {squad.network}
          </span>
        </span>
      </span>
      <span className="flex flex-wrap gap-x-5 gap-y-2">
        <Stat label="Squads" value={`${squad.threshold} of ${squad.voters}`} />
        <Stat label="Value" value={valueOf(squad.holdings)} />
        <Stat label="You" value={squad.role} />
      </span>
      {squad.watched && <span className="font-mono text-[11px] text-muted-foreground">ALREADY WATCHED</span>}
    </button>
  );
}

function valueOf(holdings: ChatSquad["holdings"]): string {
  if (holdings.status === "devnet") return "devnet";
  if (holdings.status === "failed") return "—";
  return `${compactUsd.format(holdings.valueUsd)} · ${holdings.coinCount} ${holdings.coinCount === 1 ? "coin" : "coins"}`;
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex flex-col gap-[3px]">
      <span className={MONO_LABEL}>{label}</span>
      <span className="font-mono text-[13px]">{value}</span>
    </span>
  );
}
