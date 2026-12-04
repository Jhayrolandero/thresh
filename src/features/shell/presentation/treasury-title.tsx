import { connection } from "next/server";

import { watchedLabels } from "@/features/rules/application/server-rules";

import { RenamableTitle } from "./renamable-title";

/** The header title: the treasury's saved label (per network), "Unnamed treasury" when it is not watched. Click a watched name to rename it. */
export async function TreasuryTitle({ address }: { address: string }) {
  await connection();
  const labels = await watchedLabels(address).catch(() => ({}));
  return <RenamableTitle address={address} labels={labels} />;
}

export function TreasuryTitleFallback() {
  return <h1 className="h-[33px] w-48 rounded bg-secondary text-[22px] font-bold tracking-tight" aria-busy="true" />;
}
