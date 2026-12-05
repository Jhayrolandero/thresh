import "server-only";

import { cookies } from "next/headers";

import { createServerDb } from "@/features/treasury/data/db/server-db";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { createServerSolanaRpc } from "@/features/treasury/data/solana/server-rpc";
import { readSquadMembers } from "@/features/treasury/data/solana/squad-members";
import { squadsActivity } from "@/features/treasury/data/solana/squads-activity";
import { squadsVaultIndex } from "@/features/treasury/data/solana/squads";
import { knownMultisigOf } from "@/features/treasury/domain/public-treasuries";
import type { SolanaNetwork } from "@/features/treasury/domain/solana-account";
import type { WatchedTreasury } from "@/features/treasury/domain/watched-treasury";

import { readSessionSecret } from "../data/auth-env";
import { openSession } from "../data/session-token";
import { EDIT_CHECK_FAILED_LINE, EDIT_REFUSED_LINE, type EditableTreasury } from "../domain/edit-rights";
import { SESSION_COOKIE, type Session } from "../domain/login";
import { checkEditAccess, type EditAccess } from "./edit-access";
import { createEditRights, type EditOptions } from "./edit-rights";
import { watchOwner, type WatchOwner } from "./watch-owner";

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

/** One per server instance, so the 5-minute membership and trace caches are shared by every request it serves. */
const editRights = createEditRights({
  readMembers: (network, multisig) => readSquadMembers(createServerSolanaRpc(network), multisig),
  vaultIndexOf: squadsVaultIndex,
  knownMultisig: knownMultisigOf,
  traceVault: async (network, address) => {
    const activity = await squadsActivity(createServerSolanaRpc(network), network, address);
    // Some transactions went unread: "not a vault" can't be told from "couldn't read", so it isn't cached.
    if (activity.verdict === "unknown") throw new Error("the vault's transactions could not all be read");
    return activity.vaultOf?.multisig ?? null;
  },
  now: Date.now,
});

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

/**
 * For lists (the sidebar): whether this wallet may change the treasury, without tracing vaults
 * through their transactions (stored and known links only). A failed read counts as no.
 */
export async function canEditWatched(wallet: string | null, treasury: EditableTreasury): Promise<boolean> {
  return (await editAccess(wallet, treasury, { trace: false })).canEdit;
}

/**
 * For one treasury's page (and its heading): whether to show edit controls, and whether the chain
 * could not be read. Traces a vault with no stored link, the same answer as the actions give, and
 * saves the Squad link that check verifies on chain (see checkEditAccess) so lists pick it up.
 */
export async function editAccess(wallet: string | null, treasury: EditableTreasury, options?: EditOptions): Promise<EditAccess> {
  return checkEditAccess(
    {
      canEdit: editRights.canEdit,
      verifiedOwner: (row) => resolveWatchOwner(row, null),
      saveLink: async (row, multisig) => {
        await new TreasuryRepository(createServerDb()).linkVault(row.address, row.network, multisig);
      },
    },
    wallet,
    treasury,
    options,
  );
}

/**
 * How a treasury is saved when someone watches it: as a Squads vault of a multisig only when that
 * link holds on chain (see watchOwner). The page's claim is a candidate, never trusted.
 */
export async function resolveWatchOwner(target: Target, claim: string | null, options?: EditOptions): Promise<WatchOwner> {
  const existing = await new TreasuryRepository(createServerDb()).get(target.address, target.network).catch(() => null);
  return watchOwner((candidates) => editRights.linkOf(target.network, target.address, candidates, options), { address: target.address, claim, existing, vaultIndexOf: squadsVaultIndex });
}
