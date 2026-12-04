import { timingSafeEqual } from "node:crypto";

import { SOLANA_NETWORKS, type SolanaNetwork } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import type { TickFilter } from "../application/run-watch-tick";
import { runServerWatchTick } from "../application/server-watch";
import { readCronSecret } from "../data/watch-env";

/** Compares without leaking where two secrets differ. */
function sameSecret(given: string, secret: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const isNetwork = (value: string): value is SolanaNetwork => (SOLANA_NETWORKS as readonly string[]).includes(value);

/** ?only=<address>[&network=devnet|mainnet]: tick only that treasury (e2e:alerts). Absent: undefined. Malformed: null. */
function readFilter(url: URL): TickFilter | undefined | null {
  const address = url.searchParams.get("only");
  const network = url.searchParams.get("network");
  if (address === null) return network === null ? undefined : null;
  if (!isSolanaAddress(address)) return null;
  if (network === null) return { address };
  return isNetwork(network) ? { address, network } : null;
}

/**
 * GET /api/cron/watch (Vercel Cron): runs one tick of the watch loop and
 * answers with a summary. Needs "Authorization: Bearer <CRON_SECRET>" (Vercel
 * Cron sends it when the variable is set). With no secret set it refuses
 * everyone, so an unconfigured deploy never runs a tick for a stranger.
 * Opt-in, behind the same secret: ?only=<address>&network=<network> ticks
 * just that watched treasury (the e2e check uses it so it never drafts on
 * other treasuries). Without it, every watched treasury, as before.
 */
export async function handleCronRequest(request: Request): Promise<Response> {
  const secret = readCronSecret();
  const given = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!secret || !given || !sameSecret(given, secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  const only = readFilter(new URL(request.url));
  if (only === null) return Response.json({ error: "only must be a Solana address, network mainnet or devnet" }, { status: 400, headers: { "cache-control": "no-store" } });
  try {
    const summary = only ? await runServerWatchTick(undefined, only) : await runServerWatchTick();
    return Response.json(summary, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "the tick failed" }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
