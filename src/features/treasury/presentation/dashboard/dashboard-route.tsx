import { notFound } from "next/navigation";
import { connection } from "next/server";

import { isMember } from "@/features/auth/application/server-member";

import { getCachedDashboard } from "../../application/server-dashboard";
import { parseNetwork } from "../../domain/network";
import { isSolanaAddress } from "../../domain/solana-address";
import { Dashboard } from "./dashboard";

/** The dashboard for the address and ?network= of the request. Reads the request first, so it renders per visit. */
export async function DashboardRoute({
  params,
  searchParams,
}: {
  params: Promise<{ address: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { address } = await params;
  if (!isSolanaAddress(address)) notFound();
  const network = parseNetwork((await searchParams).network);
  await connection();
  // Started before the membership read, so the tiles load while it runs.
  const run = getCachedDashboard(address, network);
  return <Dashboard run={run} member={await isMember(address, network)} />;
}
