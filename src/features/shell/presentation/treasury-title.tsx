import { connection } from "next/server";

import { watchedLabels } from "@/features/rules/application/server-rules";

import { TitleText } from "./title-text";

/** The header title: the treasury's saved label (per network), "Unnamed treasury" when it is not watched. */
export async function TreasuryTitle({ address }: { address: string }) {
  await connection();
  const labels = await watchedLabels(address).catch(() => ({}));
  return <TitleText labels={labels} />;
}

export function TreasuryTitleFallback() {
  return <h1 className="h-[33px] w-48 rounded bg-secondary text-[22px] font-bold tracking-tight" aria-busy="true" />;
}
