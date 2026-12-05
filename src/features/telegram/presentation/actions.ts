"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { checkEditRights } from "@/features/auth/application/server-auth";
import { recordAfterResponse } from "@/features/ops/application/server-activity";
import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { issueServerLinkCode, unlinkServerTreasury, type ServerLinkCode } from "../application/server-telegram";

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: string };

const target = z.object({ address: z.string().refine(isSolanaAddress, "not a Solana address"), network: z.enum(SOLANA_NETWORKS) });

const NOT_WATCHED = "This treasury isn't watched yet.";
// Driver errors can carry hosts: never show them.
const FAILED = "Couldn't reach the database. Try again in a moment.";

/** A fresh one-use code for the Alerts banner (it replaces the treasury's earlier unused ones). A /link is started by a member only. */
export async function issueLinkCodeAction(input: unknown): Promise<ActionResult<ServerLinkCode>> {
  const parsed = target.safeParse(input);
  if (!parsed.success) return { ok: false, error: NOT_WATCHED };
  const allowed = await checkEditRights(parsed.data);
  if (!allowed.ok) return allowed;
  try {
    const issued = await issueServerLinkCode(parsed.data, allowed.wallet);
    return issued ? { ok: true, data: issued } : { ok: false, error: NOT_WATCHED };
  } catch {
    return { ok: false, error: FAILED };
  }
}

export async function unlinkTelegramAction(input: unknown): Promise<ActionResult<null>> {
  const parsed = target.safeParse(input);
  if (!parsed.success) return { ok: false, error: NOT_WATCHED };
  const allowed = await checkEditRights(parsed.data);
  if (!allowed.ok) return allowed;
  let removed: boolean;
  try {
    removed = await unlinkServerTreasury(parsed.data);
  } catch {
    return { ok: false, error: FAILED };
  }
  // Only a group that was really unlinked is an event.
  if (removed) recordAfterResponse({ action: "telegram_unlink", wallet: allowed.wallet, treasury: parsed.data });
  revalidatePath("/t/[address]/alerts", "page");
  return { ok: true, data: null };
}
