import "server-only";

import { cache } from "react";

import { watchedTreasuriesAt } from "@/features/rules/application/server-rules";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";

import { memberNetworks, type MemberNetworks } from "./member-networks";
import { canEditWatched, readServerSession } from "./server-auth";

/** Per network, whether this request's wallet is a member of the treasury at address. One read per request. */
export const readMemberNetworks = cache(async (address: string): Promise<MemberNetworks> => {
  const session = await readServerSession();
  if (!session) return {};
  const rows = await watchedTreasuriesAt(address).catch(() => []);
  return memberNetworks(session.wallet, address, rows, canEditWatched);
});

/** Whether this request's wallet is a member of the treasury at address on network; rules and alerts are for members only. */
export async function isMember(address: string, network: SolanaNetwork): Promise<boolean> {
  return (await readMemberNetworks(address))[network] === true;
}
