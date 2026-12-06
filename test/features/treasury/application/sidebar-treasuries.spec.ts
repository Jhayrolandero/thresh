import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { guestOwner, walletOwner, type Owner } from "@/features/auth/domain/owner";
import { sidebarTreasuries, type SidebarDeps } from "@/features/treasury/application/sidebar-treasuries";
import * as schema from "@/features/treasury/data/db/schema";
import { treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { WatcherRepository } from "@/features/treasury/data/db/watcher-repository";
import { JITO_VAULT, PUBLIC_TREASURIES, PYTH_OPS_VAULT } from "@/features/treasury/domain/public-treasuries";

const HOOK_TIMEOUT_MS = 30_000;
const MEMBER = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const OTHER = "H6ARHf6YXhGYeQfUzQNGk6rDNnLBQKrenN712K4AQJEG";
const MINE = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";
const THEIRS = "AzYzZ7zjV6xGz1hnREFUA98f6LoTYzpDtYq8m8iGdP65";
const SQUAD_VAULT = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJB3";
const guestA = guestOwner("AAAAAAAAAAAAAAAAAAAAAA");
const guestB = guestOwner("BBBBBBBBBBBBBBBBBBBBBB");

describe("what the sidebar lists (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const repo = new TreasuryRepository(db);
  const watchers = new WatcherRepository(db);
  /** Members of a Squad are looked up on chain in the app; here only MEMBER is one, of SQUAD_VAULT. */
  const deps = (): SidebarDeps => ({
    watchedBy: (owner) => watchers.listTreasuries(owner),
    all: () => repo.list(),
    exampleRows: (examples) =>
      repo.listByAddresses(
        examples.map((e) => e.address),
        "mainnet",
      ),
    isMember: async (wallet, treasury) => wallet === MEMBER && treasury.address === SQUAD_VAULT,
    examples: PUBLIC_TREASURIES,
  });
  const watch = async (address: string, owner: Owner) => watchers.add((await repo.watch({ address, network: "mainnet", kind: "wallet", label: address.slice(0, 4) })).id, owner);
  const yours = async (owner: Owner | null) => (await sidebarTreasuries(deps(), owner)).yours.map((t) => t.address);
  const examples = async (owner: Owner | null) => (await sidebarTreasuries(deps(), owner)).examples.map((e) => e.address);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(treasuries);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  it("a guest's watched treasury shows in that guest's sidebar only: another guest, a wallet and a visitor with no cookie do not see it", async () => {
    await watch(MINE, guestA);
    expect(await yours(guestA)).toEqual([MINE]);
    expect(await yours(guestB)).toEqual([]);
    expect(await yours(walletOwner(OTHER))).toEqual([]);
    expect(await yours(null)).toEqual([]);
  });

  it("logged out (a guest or no cookie yet) sees the public examples, and only those besides their own", async () => {
    await watch(THEIRS, guestB);
    for (const owner of [guestA, null]) {
      const list = await sidebarTreasuries(deps(), owner);
      expect(list.yours).toEqual([]);
      expect(list.examples.map((e) => e.address)).toEqual([JITO_VAULT, PYTH_OPS_VAULT]);
    }
  });

  it("an example is listed by name even when nobody has watched it, and carries its row once somebody has", async () => {
    expect((await sidebarTreasuries(deps(), null)).examples).toMatchObject([
      { address: JITO_VAULT, name: "Jito Foundation", treasury: null },
      { address: PYTH_OPS_VAULT, name: "Pyth operations", treasury: null },
    ]);
    await watch(JITO_VAULT, guestB);
    expect((await sidebarTreasuries(deps(), null)).examples[0].treasury).toMatchObject({ address: JITO_VAULT });
  });

  it("a treasury the visitor watched is not repeated among the examples", async () => {
    await watch(JITO_VAULT, guestA);
    expect(await yours(guestA)).toEqual([JITO_VAULT]);
    expect(await examples(guestA)).toEqual([PYTH_OPS_VAULT]);
    expect(await examples(guestB)).toEqual([JITO_VAULT, PYTH_OPS_VAULT]);
  });

  it("a logged-in wallet sees what it watched and the treasuries whose Squad lists it as a member, once each", async () => {
    await watch(MINE, walletOwner(MEMBER));
    await watch(SQUAD_VAULT, guestB);
    await watch(THEIRS, guestB);
    expect((await yours(walletOwner(MEMBER))).sort()).toEqual([MINE, SQUAD_VAULT].sort());
    // Watching a treasury it is also a member of lists it once.
    await watch(SQUAD_VAULT, walletOwner(MEMBER));
    expect((await yours(walletOwner(MEMBER))).sort()).toEqual([MINE, SQUAD_VAULT].sort());
    // A wallet that is not a member sees neither, and never the other guest's treasuries.
    expect(await yours(walletOwner(OTHER))).toEqual([]);
  });

  it("a guest is never checked for Squad membership (only a wallet is)", async () => {
    await watch(SQUAD_VAULT, guestB);
    expect(await yours(guestA)).toEqual([]);
  });

  it("a failed membership check leaves the treasury out; it does not fail the list", async () => {
    await watch(SQUAD_VAULT, guestB);
    const list = await sidebarTreasuries({ ...deps(), isMember: async () => Promise.reject(new Error("rpc down")) }, walletOwner(MEMBER));
    expect(list.yours).toEqual([]);
  });
});
