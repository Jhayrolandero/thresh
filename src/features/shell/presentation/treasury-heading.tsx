import { cache } from "react";
import { connection } from "next/server";

import { watchedLabels } from "@/features/rules/application/server-rules";

import { TreasuryIdentity } from "./treasury-identity";

const labelsOf = cache((address: string) => watchedLabels(address).catch(() => ({})));

/** The header row for a treasury: its saved label (per network), "Unnamed treasury" when it is not watched. */
export async function TreasuryHeading({ address }: { address: string }) {
  await connection();
  return <TreasuryIdentity address={address} labels={await labelsOf(address)} />;
}

export function TreasuryHeadingFallback() {
  return (
    <div className="flex items-center gap-4" aria-busy="true">
      <div className="t-shimmer size-[60px]" />
      <div className="t-shimmer h-[30px] w-56" />
    </div>
  );
}
