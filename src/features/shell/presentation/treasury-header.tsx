import { Suspense } from "react";

import { TreasuryHeading, TreasuryHeadingFallback } from "./treasury-heading";
import { TreasuryTabs } from "./treasury-tabs";

/** The treasury's header: a band of moving light dots behind the avatar, name and tags, then the tabs. */
export function TreasuryHeader({ address }: { address: string }) {
  return (
    <header className="relative overflow-hidden border-b border-border">
      <div className="t-band absolute inset-0 opacity-20" aria-hidden />
      <div className="absolute inset-0 bg-[linear-gradient(90deg,#0a0a0a_0%,rgba(10,10,10,0.55)_40%,rgba(10,10,10,0)_75%)]" aria-hidden />
      <div className="relative flex flex-col gap-5 px-7 pt-14">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
          <Suspense fallback={<TreasuryHeadingFallback />}>
            <TreasuryHeading address={address} />
          </Suspense>
        </div>
        <TreasuryTabs address={address} />
      </div>
    </header>
  );
}
