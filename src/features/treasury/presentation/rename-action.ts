"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";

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

/**
 * Renames a watched treasury from its page header. No sign-in exists yet, so anyone who can open
 * the app can rename a treasury: the same trust model as the rules actions.
 */
export async function renameTreasuryAction(raw: unknown): Promise<RenameResult> {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That treasury is not valid." };
  try {
    const label = await renameServerTreasury(parsed.data, parsed.data.label);
    // The sidebar and the header read labels from the database per request.
    revalidatePath("/", "layout");
    return { ok: true, label };
  } catch (error) {
    // Driver errors can carry hosts: only our own input errors are shown.
    return { ok: false, error: error instanceof LabelInputError ? error.message : "Couldn't save that. Try again in a moment." };
  }
}
