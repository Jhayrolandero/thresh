import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { ModelSettingsRepository } from "@/features/agent/data/model-settings-repository";
import * as schema from "@/features/treasury/data/db/schema";
import { aiModelSettings } from "@/features/treasury/data/db/schema";

const HOOK_TIMEOUT_MS = 30_000;
const MAYA = "H4kPmaya111111111111111111111111111111v9Xe";
const T1 = new Date("2026-12-05T10:00:00Z");
const T2 = new Date("2026-12-05T11:00:00Z");

describe("ModelSettingsRepository (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const repo = new ModelSettingsRepository(db);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "./drizzle" });
  }, HOOK_TIMEOUT_MS);
  afterAll(() => client.close());
  beforeEach(async () => {
    await db.delete(aiModelSettings);
  });

  it("starts empty", async () => {
    expect(await repo.list()).toEqual([]);
  });

  it("save makes the row, a second save replaces it, and each clears the old error", async () => {
    await repo.save("agent", "openrouter", "x/y", MAYA, T1);
    await repo.recordError("agent", "boom", T1);
    await repo.save("agent", "proxy", "gpt-6", MAYA, T2);
    expect(await repo.list()).toEqual([{ role: "agent", provider: "proxy", model: "gpt-6", updatedBy: MAYA, updatedAt: T2, lastError: null, lastErrorAt: null }]);
  });

  it("recordError makes a row with no override for a role that has none, and keeps an existing override", async () => {
    await repo.recordError("fast", "HTTP 429", T1);
    expect((await repo.list())[0]).toMatchObject({ role: "fast", provider: null, model: null, updatedBy: null, lastError: "HTTP 429", lastErrorAt: T1 });
    await repo.save("agent", "proxy", "a", MAYA, T1);
    await repo.recordError("agent", "HTTP 500", T2);
    expect((await repo.list()).find((r) => r.role === "agent")).toMatchObject({ provider: "proxy", model: "a", lastError: "HTTP 500" });
  });

  it("reset drops the override, keeps the row and records who did it", async () => {
    await repo.save("agent", "proxy", "a", MAYA, T1);
    await repo.reset("agent", MAYA, T2);
    expect(await repo.list()).toEqual([{ role: "agent", provider: null, model: null, updatedBy: MAYA, updatedAt: T2, lastError: null, lastErrorAt: null }]);
  });

  it("clearError clears a note and leaves the override and the who/when alone", async () => {
    await repo.save("agent", "proxy", "a", MAYA, T1);
    await repo.recordError("agent", "boom", T2);
    await repo.clearError("agent");
    expect((await repo.list())[0]).toMatchObject({ provider: "proxy", updatedAt: T1, lastError: null, lastErrorAt: null });
  });
});
