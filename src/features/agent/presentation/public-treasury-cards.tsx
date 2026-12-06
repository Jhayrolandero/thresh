"use client";

import { useEffect, useState } from "react";

import { DitherArt } from "@/common/dither/dither-art";
import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { PUBLIC_TREASURIES, type PublicTreasury } from "@/features/treasury/domain/public-treasuries";
import { PublishPricesAsOf } from "@/features/shell/presentation/shell-state";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { PublicTreasuriesResponse } from "@/features/treasury/application/public-treasury-prices";

const PUBLIC_TREASURIES_PATH = "/api/public-treasuries";

const compactUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });

/** "Or try a public treasury" (HFHome). The numbers are read live on the server; with none, the cards show without them. */
export function PublicTreasuryCards({ onPick }: { onPick: (message: string) => void }) {
  const prices = usePublicTreasuryPrices();
  const asOf = prices?.asOf ? `${new Date(prices.asOf).toISOString().slice(11, 16)} UTC` : null;

  return (
    <section className="mx-auto flex w-full max-w-[760px] flex-col gap-3.5 px-6 pt-8 pb-10" aria-label="Public treasuries">
      <PublishPricesAsOf at={prices?.asOf ? Date.parse(prices.asOf) : null} />
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-60 flex-1 flex-col gap-1">
          <h2 className="text-lg font-semibold tracking-[-0.01em]">Or try a public treasury</h2>
          <p className="text-[13.5px] text-muted-foreground">Recorded values, priced by CoinGecko.</p>
        </div>
        {asOf && (
          <span className="font-mono text-[11px] text-dim">
            {COINGECKO_ATTRIBUTION} · Prices as of {asOf}
          </span>
        )}
      </div>
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(300px,100%),1fr))] gap-4">
        {PUBLIC_TREASURIES.map((treasury) => (
          <TreasuryCard
            key={treasury.id}
            treasury={treasury}
            reading={prices?.treasuries.find((t) => t.address === treasury.address)}
            onPick={() => onPick(`Check the ${treasury.name} treasury: ${treasury.address}`)}
          />
        ))}
      </div>
    </section>
  );
}

/** Each card's corner dither and glow, by treasury: the canvas gives Jito a warm diamond and Pyth a teal orb. */
const CARD_ART: Record<string, { glow: string; variant: "diamond" | "orb"; tone: "warm" | "teal" }> = {
  jito: { glow: "rgba(255,90,38,0.16)", variant: "diamond", tone: "warm" },
  pyth: { glow: "rgba(45,140,130,0.22)", variant: "orb", tone: "teal" },
};
const DEFAULT_ART = CARD_ART.jito;

function TreasuryCard({
  treasury,
  reading,
  onPick,
}: {
  treasury: PublicTreasury;
  reading: PublicTreasuriesResponse["treasuries"][number] | undefined;
  onPick: () => void;
}) {
  const live = reading?.totalValueUsd !== undefined && reading.holdingCount !== undefined;
  const art = CARD_ART[treasury.id] ?? DEFAULT_ART;
  return (
    <button
      type="button"
      onClick={onPick}
      style={{ background: `radial-gradient(ellipse 80% 70% at 100% 0%, ${art.glow}, rgba(10,10,10,0) 70%), var(--card)` }}
      className="relative flex min-w-0 cursor-pointer flex-col gap-[18px] overflow-hidden border border-border px-5 py-[18px] text-left text-foreground transition-colors outline-none hover:border-line-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
    >
      <DitherArt variant={art.variant} tone={art.tone} className="absolute -top-4 -right-4 size-[84px]" />
      <span className="relative flex flex-col gap-1">
        <span className="text-base font-medium">
          {treasury.name}
          <span className="ml-1.5 font-mono text-[11px] tracking-[0.08em] text-muted-foreground">WATCH →</span>
        </span>
        <span className="truncate font-mono text-xs text-dim">
          {shortenAddress(treasury.address)}
          {treasury.note ? ` · ${treasury.note}` : ""}
        </span>
      </span>
      {live && (
        <span className="relative flex items-end gap-7">
          <Stat label="Value" value={compactUsd.format(reading.totalValueUsd!)} />
          <Stat label="Coins" value={String(reading.holdingCount)} />
        </span>
      )}
    </button>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <span className="flex flex-col gap-1">
      <span className="font-mono text-[11px] tracking-[0.08em] text-dim uppercase">{label}</span>
      <span className="font-mono text-xl">{value}</span>
    </span>
  );
}

/** The live readings, or null while loading and when the request fails (the cards then show no numbers). */
function usePublicTreasuryPrices(): PublicTreasuriesResponse | null {
  const [prices, setPrices] = useState<PublicTreasuriesResponse | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch(PUBLIC_TREASURIES_PATH, { signal: controller.signal })
      .then((response) => (response.ok ? (response.json() as Promise<PublicTreasuriesResponse>) : null))
      .then(setPrices)
      .catch(() => {});
    return () => controller.abort();
  }, []);
  return prices;
}
