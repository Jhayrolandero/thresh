import { timingSafeEqual } from "node:crypto";

import { runServerWatchTick } from "../application/server-watch";
import { readCronSecret } from "../data/watch-env";

/** Compares without leaking where two secrets differ. */
function sameSecret(given: string, secret: string): boolean {
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

/**
 * GET /api/cron/watch (Vercel Cron): runs one tick of the watch loop and
 * answers with a summary. Needs "Authorization: Bearer <CRON_SECRET>" (Vercel
 * Cron sends it when the variable is set). With no secret set it refuses
 * everyone, so an unconfigured deploy never runs a tick for a stranger.
 */
export async function handleCronRequest(request: Request): Promise<Response> {
  const secret = readCronSecret();
  const given = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!secret || !given || !sameSecret(given, secret)) {
    return Response.json({ error: "unauthorized" }, { status: 401, headers: { "cache-control": "no-store" } });
  }
  try {
    const summary = await runServerWatchTick();
    return Response.json(summary, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ error: "the tick failed" }, { status: 500, headers: { "cache-control": "no-store" } });
  }
}
