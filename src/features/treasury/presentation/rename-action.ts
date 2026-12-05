"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

import { checkEditRights } from "@/features/auth/application/server-auth";
import { recordAfterResponse } from "@/features/ops/application/server-activity";

import { LabelInputError } from "../application/rename-treasury";
import { renameServerTreasury } from "../application/server-treasuries";
import { SOLANA_NETWORKS } from "../domain/solana-account";
import { isSolanaAddress } from "../domain/solana-address";

export type RenameResult = { ok: true; label: string } | { ok: false; error: string };

const input = z.object({
  address: z.string().refine(isSolanaAddress, "not a Solana address"),
  network: z.enum(SOLANA_NETWORKS),
  label: z.string(),
});

/** Renames a watched treasury from its page header: a member of its Squad only (or the wallet itself). */
export async function renameTreasuryAction(raw: unknown): Promise<RenameResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That treasury is not valid." };
  const allowed = await checkEditRights(parsed.data);
  if (!allowed.ok) return allowed;
  try {
    const label = await renameServerTreasury(parsed.data, parsed.data.label);
    // The sidebar and the header read labels from the database per request.
    revalidatePath("/", "layout");
    recordAfterResponse({ action: "rename", wallet: allowed.wallet, treasury: parsed.data, detail: label });
    return { ok: true, label };
  } catch (error) {
    // Driver errors can carry hosts: only our own input errors are shown.
    return { ok: false, error: error instanceof LabelInputError ? error.message : "Couldn't save that. Try again in a moment." };
  }
}
