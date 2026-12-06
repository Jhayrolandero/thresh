import type { Owner } from "@/features/auth/domain/owner";

import type { PublicTreasury } from "../domain/public-treasuries";
import type { WatchedTreasury } from "../domain/watched-treasury";

export type SidebarDeps = {
  /** The treasuries this owner watched. */
  watchedBy(owner: Owner): Promise<WatchedTreasury[]>;
  /** Every stored treasury: only a logged-in wallet's membership is checked over them. */
  all(): Promise<WatchedTreasury[]>;
  /** The stored rows of the public examples (on mainnet), when someone has watched them. */
  exampleRows(examples: readonly PublicTreasury[]): Promise<WatchedTreasury[]>;
  /** Whether the wallet may edit the treasury (its Squad lists the wallet as a member; stored and known links only). */
  isMember(wallet: string, treasury: WatchedTreasury): Promise<boolean>;
  examples: readonly PublicTreasury[];
};

/** A public example: its published name, and the stored row when somebody has watched it (the badge needs one; the page does not). */
export type SidebarExample = { address: string; name: string; initials: string; treasury: WatchedTreasury | null };

export type SidebarTreasuries = { yours: WatchedTreasury[]; examples: SidebarExample[] };

/**
 * What the sidebar lists (user decision, 2026-12-06): the treasuries this visitor watched, then the public examples.
 * A logged-in wallet's own list also holds the treasuries whose Squad lists it as a member. Other visitors' treasuries are never listed.
 * A treasury already in the visitor's own list is not repeated among the examples.
 */
export async function sidebarTreasuries(deps: SidebarDeps, owner: Owner | null): Promise<SidebarTreasuries> {
  const [yours, rows] = await Promise.all([ownList(deps, owner), deps.exampleRows(deps.examples)]);
  const listed = new Set(yours.map((t) => t.id));
  const examples = deps.examples.flatMap((example): SidebarExample[] => {
    const treasury = rows.find((row) => row.address === example.address && row.network === "mainnet") ?? null;
    if (treasury && listed.has(treasury.id)) return [];
    return [{ address: example.address, name: example.name, initials: example.initials, treasury }];
  });
  return { yours, examples };
}

async function ownList(deps: SidebarDeps, owner: Owner | null): Promise<WatchedTreasury[]> {
  if (!owner) return [];
  const watched = await deps.watchedBy(owner);
  if (owner.kind !== "wallet") return watched;
  const have = new Set(watched.map((t) => t.id));
  const others = (await deps.all()).filter((t) => !have.has(t.id));
  const member = await Promise.all(others.map((t) => deps.isMember(owner.id, t).catch(() => false)));
  return [...watched, ...others.filter((_, i) => member[i])];
}
