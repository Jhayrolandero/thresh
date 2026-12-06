"use server";

import { z } from "zod";

import { SOLANA_NETWORKS } from "@/features/treasury/domain/solana-account";
import { isSolanaAddress } from "@/features/treasury/domain/solana-address";

import { MAX_CURSOR_LENGTH } from "../data/dto/transfers";
import { readHistoryPage } from "../application/server-history";
import type { HistoryPage } from "../application/get-history";

export type LoadOlderResult = { ok: true; page: HistoryPage } | { ok: false; error: string };

const input = z.object({
  address: z.string().refine(isSolanaAddress),
  network: z.enum(SOLANA_NETWORKS),
  cursor: z.string().min(1).max(MAX_CURSOR_LENGTH),
  beforeMs: z.number().int().nonnegative().optional(),
});

const FAILED = "Couldn't load older transactions right now.";

/** "Load older": the next page of a treasury's history. A server action is callable by anyone, so the member check runs in readHistoryPage. */
export async function loadOlderHistoryAction(raw: unknown): Promise<LoadOlderResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: FAILED };
  try {
    const result = await readHistoryPage(parsed.data);
    if (result.status !== "ok") return { ok: false, error: "Only members of this Squad can see its history." };
    // A transfer source that failed on this page: say so and keep what is on screen, no half page.
    if (result.page.transfers === "failed") return { ok: false, error: FAILED };
    return { ok: true, page: result.page };
  } catch {
    return { ok: false, error: FAILED };
  }
}
