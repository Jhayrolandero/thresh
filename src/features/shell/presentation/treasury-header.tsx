import { Suspense } from "react";

import { shortenAddress } from "@/features/treasury/domain/solana-address";
import { CopyAddressButton } from "./copy-address-button";
import { TreasuryStatus } from "./treasury-status";
import { TreasuryTabs } from "./treasury-tabs";
import { TreasuryTitle, TreasuryTitleFallback } from "./treasury-title";

export function TreasuryHeader({ address }: { address: string }) {
  return (
    <header className="border-b border-border pt-6">
      <div className="flex flex-wrap items-center gap-3">
        <Suspense fallback={<TreasuryTitleFallback />}>
          <TreasuryTitle address={address} />
        </Suspense>
        <span className="flex items-center gap-1 rounded-md border border-input bg-secondary py-0.5 pr-0.5 pl-2 font-mono text-xs text-muted-foreground">
          <span title={address}>{shortenAddress(address)}</span>
          <CopyAddressButton address={address} />
        </span>
        <TreasuryStatus address={address} />
      </div>
      <TreasuryTabs address={address} />
    </header>
  );
}
