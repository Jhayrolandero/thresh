"use client";

import { useEffect, useState } from "react";
import { ChevronRightIcon } from "lucide-react";

import { COINGECKO_ATTRIBUTION } from "@/features/treasury/domain/attribution";
import { PUBLIC_TREASURIES, type PublicTreasury } from "@/features/treasury/domain/public-treasuries";
import { shortenAddress } from "@/features/treasury/domain/solana-address";
import type { PublicTreasuriesResponse } from "@/features/treasury/application/public-treasury-prices";

const PUBLIC_TREASURIES_PATH = "/api/public-treasuries";

const compactUsd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", notation: "compact", maximumFractionDigits: 2 });

/** "Or try a public treasury" (HFHome). The numbers are read live on the server; with none, the cards show without them. */
export function PublicTreasuryCards({ onPick }: { onPick: (message: string) => void }) {
  const prices = usePublicTreasuryPrices();
  const asOf = prices?.asOf ? `${new Date(prices.asOf).toISOString().slice(11, 16)} UTC` : null;

  return (
    <section className="flex flex-col gap-2.5" aria-label="Public treasuries">
      <div className="flex items-baseline gap-3">
        <span className="font-mono text-[11px] tracking-[0.06em] text-dim uppercase">Or try a public treasury</span>
        {asOf && (
          <span className="ml-auto font-mono text-[11px] text-dim">
            {COINGECKO_ATTRIBUTION} · Prices as of {asOf}
          </span>
        )}
      </div>
      <div className="grid grid-cols-2 gap-2.5">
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
  return (
    <button
      type="button"
      onClick={onPick}
      className="flex min-w-0 items-center gap-3 rounded-[10px] border border-border bg-card p-3.5 text-left transition-colors outline-none hover:border-input focus-visible:ring-3 focus-visible:ring-ring/50"
    >
      <span className="grid size-9 shrink-0 place-items-center rounded-md bg-[#2B2F2A] text-[15px] font-bold">{treasury.initials}</span>
      <span className="flex min-w-0 flex-col gap-[3px]">
        <span className="font-semibold">{treasury.name}</span>
        <span className="truncate font-mono text-xs text-dim">
          {shortenAddress(treasury.address)}
          {treasury.note ? ` · ${treasury.note}` : ""}
        </span>
      </span>
      {live ? (
        <span className="ml-auto flex shrink-0 flex-col items-end gap-0.5">
          <span className="font-mono text-[15px]">{compactUsd.format(reading.totalValueUsd!)}</span>
          <span className="text-[11px] text-dim">
            {reading.holdingCount} {reading.holdingCount === 1 ? "coin" : "coins"}
          </span>
        </span>
      ) : (
        <ChevronRightIcon className="ml-auto size-4 shrink-0 text-dim" strokeWidth={1.75} aria-hidden="true" />
      )}
    </button>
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
