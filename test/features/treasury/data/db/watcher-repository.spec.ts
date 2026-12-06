import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { guestOwner, walletOwner } from "@/features/auth/domain/owner";
import * as schema from "@/features/treasury/data/db/schema";
import { treasuries, treasuryWatchers } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { WatcherRepository } from "@/features/treasury/data/db/watcher-repository";

const HOOK_TIMEOUT_MS = 30_000;
const WALLET = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const A = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
const B = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const C = "F2iVtu542e6BxB2eu224d2jyQ3CCG9zTZvkzMokfDdeW";
const guest1 = guestOwner("AAAAAAAAAAAAAAAAAAAAAA");
const guest2 = guestOwner("BBBBBBBBBBBBBBBBBBBBBB");
const wallet = walletOwner(WALLET);

describe("WatcherRepository (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const repo = new TreasuryRepository(db);
  const watchers = new WatcherRepository(db);
  const treasury = (address: string) => repo.watch({ address, network: "mainnet", kind: "wallet", label: address.slice(0, 4) });
  const addresses = async (owner: Parameters<typeof watchers.listTreasuries>[0]) => (await watchers.listTreasuries(owner)).map((t) => t.address);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(treasuries);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  it("lists only what its owner watched, the last watched first", async () => {
    const [a, b, c] = [await treasury(A), await treasury(B), await treasury(C)];
    await watchers.add(a.id, guest1);
    await watchers.add(b.id, guest1);
    await watchers.add(c.id, guest2);
    await watchers.add(a.id, wallet);
    expect(await addresses(guest1)).toEqual([B, A]);
    expect(await addresses(guest2)).toEqual([C]);
    expect(await addresses(wallet)).toEqual([A]);
    expect(await addresses(guestOwner("CCCCCCCCCCCCCCCCCCCCCC"))).toEqual([]);
  });

  it("a guest id and a wallet address are different owners even when the text matches", async () => {
    const a = await treasury(A);
    await watchers.add(a.id, guestOwner(WALLET));
    expect(await addresses(wallet)).toEqual([]);
    expect(await addresses(guestOwner(WALLET))).toEqual([A]);
  });

  it("watching twice is one row; the treasury row stays shared", async () => {
    const a = await treasury(A);
    await watchers.add(a.id, guest1);
    await watchers.add(a.id, guest1);
    await watchers.add((await treasury(A)).id, guest2);
    expect(await db.select().from(treasuryWatchers)).toHaveLength(2);
    expect(await db.select().from(treasuries)).toHaveLength(1);
  });

  it("the watcher rows go with their treasury", async () => {
    const a = await treasury(A);
    await watchers.add(a.id, guest1);
    await repo.remove(A, "mainnet");
    expect(await db.select().from(treasuryWatchers)).toEqual([]);
  });

  it("login moves the guest's treasuries to the wallet, skips one the wallet already watches, and leaves other guests alone", async () => {
    const [a, b, c] = [await treasury(A), await treasury(B), await treasury(C)];
    await watchers.add(a.id, guest1);
    await watchers.add(b.id, guest1);
    await watchers.add(b.id, wallet);
    await watchers.add(c.id, guest2);
    await watchers.adoptGuest("AAAAAAAAAAAAAAAAAAAAAA", WALLET);
    expect((await addresses(wallet)).sort()).toEqual([A, B].sort());
    expect(await addresses(guest1)).toEqual([]);
    expect(await addresses(guest2)).toEqual([C]);
    expect(await db.select().from(treasuryWatchers)).toHaveLength(3);
    // A second login moves nothing more and breaks nothing.
    await watchers.adoptGuest("AAAAAAAAAAAAAAAAAAAAAA", WALLET);
    expect(await db.select().from(treasuryWatchers)).toHaveLength(3);
  });
});
