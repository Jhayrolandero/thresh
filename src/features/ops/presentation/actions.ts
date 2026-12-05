"use server";

import { serverAdminActions } from "../application/server-ops";
import type { AdminActionResult } from "../application/admin-actions";

export type { AdminActionResult };

/** "Check now": every treasury, or only {address, network}. Operators only (a 404 for anyone else). */
export async function checkNowAction(raw?: unknown): Promise<AdminActionResult> {
  return serverAdminActions().checkNow(raw);
}

/** "Clear lease" on a treasury whose lease has run out. Operators only. */
export async function clearLeaseAction(raw: unknown): Promise<AdminActionResult> {
  return serverAdminActions().clearLease(raw);
}

/** "Retry" a Telegram post that gave up. Operators only. */
export async function retryPostAction(raw: unknown): Promise<AdminActionResult> {
  return serverAdminActions().retryPost(raw);
}
