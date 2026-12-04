import "server-only";

import { cookies } from "next/headers";

import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { createServerSolanaRpc } from "@/features/treasury/data/solana/server-rpc";
import { SQUADS_V4_PROGRAM_ID, decodeSquadsMultisigState, deriveSquadsVault } from "@/features/treasury/data/solana/squads";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { readSessionSecret } from "../data/auth-env";
import { openSession } from "../data/session-token";
import { EDIT_CHECK_FAILED_LINE, EDIT_REFUSED_LINE, type EditableTreasury } from "../domain/edit-rights";
import { SESSION_COOKIE, type Session } from "../domain/login";
import { createEditRights } from "./edit-rights";

/** The logged-in session of this request (server components and server actions), or null. */
export async function readServerSession(): Promise<Session | null> {
  const secret = readSessionSecret();
  if (!secret) return null;
  return openSession((await cookies()).get(SESSION_COOKIE)?.value, secret, Date.now());
}

/** The session from a route handler's request (its Cookie header), or null. */
export function sessionFromRequest(request: Request): Session | null {
  const secret = readSessionSecret();
  if (!secret) return null;
  const header = request.headers.get("cookie") ?? "";
  const value = header
    .split(";")
    .map((part) => part.trim())
    .find((part) => part.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
  return openSession(value ? decodeURIComponent(value) : null, secret, Date.now());
}

/** Member keys of a Squads multisig, read on chain; null when the account is not a Squads v4 multisig. */
async function readMembers(network: SolanaNetwork, multisig: string): Promise<string[] | null> {
  const account = await createServerSolanaRpc(network).getAccountInfo(multisig);
  if (!account || account.owner !== SQUADS_V4_PROGRAM_ID) return null;
  return decodeSquadsMultisigState(account.data)?.members.map((m) => m.key) ?? null;
}

/** One per server instance, so the 5-minute membership cache is shared by every request it serves. */
const editRights = createEditRights({ readMembers, deriveVault: (multisig) => deriveSquadsVault(multisig), now: Date.now });

export type EditCheck = { ok: true; wallet: string } | { ok: false; error: string };

type Target = { address: string; network: SolanaNetwork };

/**
 * May `wallet` change the treasury at target? It is read from the database (its kind and multisig),
 * unless `asWatched` says how it is about to be watched (Start watching). Never throws.
 */
export async function checkEditRightsFor(wallet: string | null, target: Target, asWatched?: Omit<EditableTreasury, "address" | "network">): Promise<EditCheck> {
  if (!wallet) return { ok: false, error: EDIT_REFUSED_LINE };
  let treasury: EditableTreasury;
  if (asWatched) {
    treasury = { ...target, ...asWatched };
  } else {
    let watched: WatchedTreasury | null;
    try {
      watched = await new TreasuryRepository(createServerDb()).get(target.address, target.network);
    } catch {
      return { ok: false, error: "Couldn't reach the database. Try again in a moment." };
    }
    // Not watched yet: only the wallet itself could change it (every change then says it isn't watched).
    treasury = watched ?? { ...target, kind: "wallet", multisigAddress: null };
  }
  try {
    return (await editRights.canEdit(wallet, treasury)) ? { ok: true, wallet } : { ok: false, error: EDIT_REFUSED_LINE };
  } catch {
    return { ok: false, error: EDIT_CHECK_FAILED_LINE };
  }
}

/** The same check for the request's own session (server actions). */
export async function checkEditRights(target: Target, asWatched?: Omit<EditableTreasury, "address" | "network">): Promise<EditCheck> {
  const session = await readServerSession();
  return checkEditRightsFor(session?.wallet ?? null, target, asWatched);
}

/** For pages: whether to show edit controls. A failed chain read hides them (the action would say why). */
export async function canEditWatched(wallet: string | null, treasury: EditableTreasury): Promise<boolean> {
  return (await editAccess(wallet, treasury)).canEdit;
}

/**
 * For pages: whether to show edit controls, and whether the chain could not be read (then the page
 * says so instead of telling a member to log in with a member wallet).
 */
export async function editAccess(wallet: string | null, treasury: EditableTreasury): Promise<{ canEdit: boolean; checkFailed: boolean }> {
  if (!wallet) return { canEdit: false, checkFailed: false };
  try {
    return { canEdit: await editRights.canEdit(wallet, treasury), checkFailed: false };
  } catch {
    return { canEdit: false, checkFailed: true };
  }
}
