import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ChatRepository } from "@/features/agent/data/chat-repository";
import { carryGuestOver } from "@/features/auth/application/guest-carry-over";
import { guestOwner, walletOwner } from "@/features/auth/domain/owner";
import * as schema from "@/features/treasury/data/db/schema";
import { chatThreads, treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { WatcherRepository } from "@/features/treasury/data/db/watcher-repository";

const HOOK_TIMEOUT_MS = 30_000;
const WALLET = "EtY4VmhXo66kgqJm9fRtEca1aPxGgiTpCjP2CY4ciz8F";
const A = "8sjM83a4u2M8YZYshLGKzYxh1VHFfbgtaytwaoEg4bUJ";
const B = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
const GUEST = "AAAAAAAAAAAAAAAAAAAAAA";
const OTHER_GUEST = "BBBBBBBBBBBBBBBBBBBBBB";
const guest = guestOwner(GUEST);
const wallet = walletOwner(WALLET);
const TREASURY = { address: A, network: "mainnet" as const };

describe("login carries the guest's treasuries and chats over (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const repo = new TreasuryRepository(db);
  const watchers = new WatcherRepository(db);
  const chats = new ChatRepository(db);
  const watch = async (address: string, owner: typeof guest) => watchers.add((await repo.watch({ address, network: "mainnet", kind: "wallet" })).id, owner);
  const addresses = async (owner: typeof guest) => (await watchers.listTreasuries(owner)).map((t) => t.address).sort();

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(chatThreads);
    await db.delete(treasuries);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  it("moves the guest's watched treasuries and chat threads to the wallet, with no duplicates", async () => {
    await watch(A, guest);
    await watch(B, guest);
    await watch(B, wallet);
    await chats.ensureThread(guest, TREASURY, "11111111-1111-4111-8111-111111111111");
    await chats.ensureThread(wallet, TREASURY, "22222222-2222-4222-8222-222222222222");
    await watch(A, guestOwner(OTHER_GUEST));

    expect(await carryGuestOver({ watchers, chats }, GUEST, WALLET)).toBe(true);

    expect(await addresses(wallet)).toEqual([A, B].sort());
    expect(await addresses(guest)).toEqual([]);
    expect(await addresses(guestOwner(OTHER_GUEST))).toEqual([A]);
    expect((await chats.listThreads(wallet, TREASURY)).map((t) => t.id).sort()).toEqual(["11111111-1111-4111-8111-111111111111", "22222222-2222-4222-8222-222222222222"]);
    expect(await chats.listThreads(guest, TREASURY)).toEqual([]);

    // Logging in again (a guest cookie that was kept) is harmless.
    expect(await carryGuestOver({ watchers, chats }, GUEST, WALLET)).toBe(true);
    expect(await addresses(wallet)).toEqual([A, B].sort());
  });

  it("reports a move that failed (nothing thrown) so the guest cookie is kept; the next login finishes it", async () => {
    await watch(A, guest);
    await chats.ensureThread(guest, TREASURY, "11111111-1111-4111-8111-111111111111");
    const failing = { adoptGuest: async () => Promise.reject(new Error("db down")) };
    expect(await carryGuestOver({ watchers, chats: failing }, GUEST, WALLET)).toBe(false);
    expect(await addresses(wallet)).toEqual([A]);
    expect((await chats.listThreads(guest, TREASURY)).length).toBe(1);
    expect(await carryGuestOver({ watchers, chats }, GUEST, WALLET)).toBe(true);
    expect((await chats.listThreads(wallet, TREASURY)).length).toBe(1);
  });
});
