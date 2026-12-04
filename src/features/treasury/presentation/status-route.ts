import { getCachedTreasuryStatus } from "../application/server-dashboard";
import { parseNetwork } from "../domain/network";
import { isSolanaAddress } from "../domain/solana-address";

/** GET ?address=&network=: the header's facts about a treasury (Squads badge, when it was read). */
export async function handleStatusRequest(request: Request): Promise<Response> {
  const params = new URL(request.url).searchParams;
  const address = params.get("address") ?? "";
  if (!isSolanaAddress(address)) return Response.json({ error: "not a Solana address" }, { status: 400 });

  const status = await getCachedTreasuryStatus(address, parseNetwork(params.get("network") ?? undefined));
  return Response.json(status, { headers: { "cache-control": "no-store" } });
}
