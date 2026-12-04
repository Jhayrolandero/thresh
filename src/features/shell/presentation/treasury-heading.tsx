import { cache } from "react";
import { connection } from "next/server";

import { canEditWatched, readServerSession } from "@/features/auth/application/server-auth";
import { watchedLabels, watchedTreasuriesAt } from "@/features/rules/application/server-rules";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { TreasuryIdentity } from "./treasury-identity";

const labelsOf = cache((address: string) => watchedLabels(address).catch(() => ({})));

/** Per network: may this visitor rename the treasury there (a member of its Squad, on chain)? */
const editableOf = cache(async (address: string): Promise<Partial<Record<SolanaNetwork, boolean>>> => {
  const session = await readServerSession();
  if (!session) return {};
  const rows = await watchedTreasuriesAt(address).catch(() => []);
  const entries = await Promise.all(rows.map(async (row) => [row.network, await canEditWatched(session.wallet, row)] as const));
  return Object.fromEntries(entries);
});

/** The header row for a treasury: its saved label (per network), "Unnamed treasury" when it is not watched. */
export async function TreasuryHeading({ address }: { address: string }) {
  await connection();
  const [labels, editable] = await Promise.all([labelsOf(address), editableOf(address)]);
  return <TreasuryIdentity address={address} labels={labels} editable={editable} />;
}

export function TreasuryHeadingFallback() {
  return (
    <div className="flex items-center gap-4" aria-busy="true">
      <div className="t-shimmer size-[60px]" />
      <div className="t-shimmer h-[30px] w-56" />
    </div>
  );
}
