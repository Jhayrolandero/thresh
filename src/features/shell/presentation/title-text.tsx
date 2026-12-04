"use client";

import { useSearchParams } from "next/navigation";

import { parseNetwork } from "@/features/treasury/domain/network";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

/** Picks the label for the page's ?network= (layouts do not get search params). */
export function TitleText({ labels }: { labels: Partial<Record<SolanaNetwork, string>> }) {
  const network = parseNetwork(useSearchParams().get("network") ?? undefined);
  return <h1 className="text-[22px] font-bold tracking-tight">{labels[network] ?? "Unnamed treasury"}</h1>;
}
