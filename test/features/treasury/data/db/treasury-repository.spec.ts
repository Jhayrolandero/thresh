import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import * as schema from "@/features/treasury/data/db/schema";
import { treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";

const WALLET = "GAdn7TZhszf5KTfwNRx3A2nP6KCRFEWucZubgdEqbJA2";
/** PGlite starts slowly when the machine is busy (e.g. a build running in parallel). */
const HOOK_TIMEOUT_MS = 30_000;
const VAULT = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";

describe("TreasuryRepository (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const repo = new TreasuryRepository(db);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(treasuries);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  it("watch returns the stored row", async () => {
    const row = await repo.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Ops" });
    expect(row).toMatchObject({ address: WALLET, network: "mainnet", kind: "wallet", label: "Ops", multisigAddress: null });
    expect(row.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(row.createdAt).toBeInstanceOf(Date);
  });

  it("linkVault turns a plain wallet row into the Squad's vault, keeps its label, and creates nothing", async () => {
    await repo.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Ops" });
    expect(await repo.linkVault(WALLET, "mainnet", VAULT)).toBe(true);
    expect(await repo.get(WALLET, "mainnet")).toMatchObject({ kind: "squads_vault", multisigAddress: VAULT, label: "Ops" });

    expect(await repo.linkVault(WALLET, "devnet", VAULT)).toBe(false);
    expect(await repo.get(WALLET, "devnet")).toBeNull();
  });

  it("linkVault leaves a row that is already a Squad vault or multisig alone", async () => {
    await repo.watch({ address: WALLET, network: "mainnet", kind: "squads_multisig" });
    expect(await repo.linkVault(WALLET, "mainnet", VAULT)).toBe(false);
    expect(await repo.get(WALLET, "mainnet")).toMatchObject({ kind: "squads_multisig", multisigAddress: null });
  });

  it("setLabel names one network's row only, and says when nothing is watched", async () => {
    await repo.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Ops" });
    await repo.watch({ address: WALLET, network: "devnet", kind: "wallet", label: "Ops" });
    expect(await repo.setLabel(WALLET, "devnet", "Test pot")).toMatchObject({ network: "devnet", label: "Test pot" });
    expect((await repo.get(WALLET, "mainnet"))?.label).toBe("Ops");
    expect(await repo.setLabel(VAULT, "mainnet", "Nope")).toBeNull();
    expect(await repo.get(VAULT, "mainnet")).toBeNull();
  });

  it("listWatchedAt finds a treasury by its vault or by its multisig", async () => {
    await repo.watch({ address: WALLET, network: "mainnet", kind: "squads_vault", multisigAddress: VAULT });
    expect((await repo.listWatchedAt(WALLET)).map((t) => t.address)).toEqual([WALLET]);
    expect((await repo.listWatchedAt(VAULT)).map((t) => t.address)).toEqual([WALLET]);
    expect(await repo.listWatchedAt("AQLXbkYSS4epcwgmh7MLMjxN8C6bNsds7tLYZfwu5dQx")).toEqual([]);
  });

  it("watching the same address and network twice is one row", async () => {
    const first = await repo.watch({ address: WALLET, network: "mainnet", kind: "wallet", label: "Ops" });
    const second = await repo.watch({ address: WALLET, network: "mainnet", kind: "squads_vault", multisigAddress: VAULT });

    expect(second.id).toBe(first.id);
    expect(second.createdAt).toEqual(first.createdAt);
    expect(second.kind).toBe("squads_vault");
    expect(second.multisigAddress).toBe(VAULT);
    expect(second.label).toBe("Ops"); // not wiped by a watch without a label
    expect(await repo.list()).toHaveLength(1);
  });

  it("a watch with a null multisig clears a stored link; leaving it out keeps it", async () => {
    await repo.watch({ address: WALLET, network: "mainnet", kind: "squads_vault", multisigAddress: VAULT });
    expect((await repo.watch({ address: WALLET, network: "mainnet", kind: "squads_vault" })).multisigAddress).toBe(VAULT);
    expect(await repo.watch({ address: WALLET, network: "mainnet", kind: "wallet", multisigAddress: null })).toMatchObject({ kind: "wallet", multisigAddress: null });
  });

  it("the same address on mainnet and devnet is two rows", async () => {
    await repo.watch({ address: VAULT, network: "mainnet", kind: "squads_vault" });
    await repo.watch({ address: VAULT, network: "devnet", kind: "squads_vault" });

    expect(await repo.list()).toHaveLength(2);
    expect((await repo.get(VAULT, "devnet"))?.network).toBe("devnet");
    expect((await repo.get(VAULT, "mainnet"))?.network).toBe("mainnet");
  });

  it("list is newest first", async () => {
    // Rows watched back to back can share a timestamp, so give each a distinct created_at.
    const watchedAt = async (address: string, network: "mainnet" | "devnet", createdAt: string) => {
      await repo.watch({ address, network, kind: "wallet" });
      await db.update(treasuries).set({ createdAt: new Date(createdAt) }).where(eq(treasuries.address, address));
    };
    await watchedAt("addr-1", "mainnet", "2026-12-01T00:00:00Z");
    await watchedAt("addr-3", "devnet", "2026-12-03T00:00:00Z");
    await watchedAt("addr-2", "mainnet", "2026-12-02T00:00:00Z");

    expect((await repo.list()).map((t) => t.address)).toEqual(["addr-3", "addr-2", "addr-1"]);
  });

  it("get returns null for an unwatched address", async () => {
    expect(await repo.get(WALLET, "mainnet")).toBeNull();
  });

  it("remove deletes only that network's row and reports whether it removed one", async () => {
    await repo.watch({ address: VAULT, network: "mainnet", kind: "squads_vault" });
    await repo.watch({ address: VAULT, network: "devnet", kind: "squads_vault" });

    expect(await repo.remove(VAULT, "devnet")).toBe(true);
    expect(await repo.get(VAULT, "devnet")).toBeNull();
    expect(await repo.get(VAULT, "mainnet")).not.toBeNull();
    expect(await repo.remove(VAULT, "devnet")).toBe(false);
  });
});
