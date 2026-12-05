import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { LoginNonceRepository } from "@/features/auth/data/login-nonce-repository";
import * as schema from "@/features/treasury/data/db/schema";
import { loginNonces } from "@/features/treasury/data/db/schema";

/** PGlite starts slowly when the machine is busy. */
const HOOK_TIMEOUT_MS = 30_000;
const T0 = new Date(Date.UTC(2026, 11, 4, 12));
const later = (ms: number) => new Date(T0.getTime() + ms);

describe("LoginNonceRepository (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const nonces = new LoginNonceRepository(db);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(loginNonces);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  it("claims a nonce once, returning what was issued", async () => {
    await nonces.issue({ nonce: "n1", issuedAt: T0, domain: "localhost:4100", expiresAt: later(300_000) });
    expect(await nonces.claim("n1", later(1000))).toEqual({ nonce: "n1", issuedAt: T0, domain: "localhost:4100" });
    expect(await nonces.claim("n1", later(2000))).toBeNull();
    expect(await nonces.claim("unknown", later(2000))).toBeNull();
  });

  it("an expired nonce cannot be claimed", async () => {
    await nonces.issue({ nonce: "n2", issuedAt: T0, domain: "thresh.app", expiresAt: later(300_000) });
    expect(await nonces.claim("n2", later(300_000))).toBeNull();
  });

  it("two claims at once: exactly one wins", async () => {
    await nonces.issue({ nonce: "n3", issuedAt: T0, domain: "thresh.app", expiresAt: later(300_000) });
    const results = await Promise.all([nonces.claim("n3", later(1)), nonces.claim("n3", later(1))]);
    expect(results.filter(Boolean)).toHaveLength(1);
  });

  it("issuing sweeps used and expired nonces, keeping live ones", async () => {
    await nonces.issue({ nonce: "used", issuedAt: T0, domain: "d", expiresAt: later(300_000) });
    await nonces.claim("used", later(1));
    await nonces.issue({ nonce: "old", issuedAt: T0, domain: "d", expiresAt: later(1000) });
    await nonces.issue({ nonce: "live", issuedAt: later(500), domain: "d", expiresAt: later(300_500) });
    await nonces.issue({ nonce: "new", issuedAt: later(2000), domain: "d", expiresAt: later(302_000) });
    const left = (await db.select().from(loginNonces)).map((r) => r.nonce).sort();
    expect(left).toEqual(["live", "new"]);
  });
});
