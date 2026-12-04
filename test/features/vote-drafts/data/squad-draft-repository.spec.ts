import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { RuleRepository } from "@/features/rules/data/rule-repository";
import { allOf, metric } from "@/features/rules/domain/check";
import * as schema from "@/features/treasury/data/db/schema";
import { squadDrafts, treasuries } from "@/features/treasury/data/db/schema";
import { TreasuryRepository } from "@/features/treasury/data/db/treasury-repository";
import { SquadDraftRepository } from "@/features/vote-drafts/data/squad-draft-repository";

const VAULT = "BvshGQBH1wTfuwhtp7QYmUbpagkdAbdnDfZ5d5tniiwn";
const MULTISIG = "3dnrpPw3JYtV1e4Xb17FqUKuu7ZxL3HmiFNWGbg4LTzc";
/** PGlite starts slowly when the machine is busy. */
const HOOK_TIMEOUT_MS = 30_000;

describe("SquadDraftRepository (in-process Postgres, real migration files)", () => {
  const client = new PGlite();
  const db = drizzle(client, { schema });
  const drafts = new SquadDraftRepository(db);
  const treasuryRepo = new TreasuryRepository(db);
  const ruleRepo = new RuleRepository(db);

  beforeAll(async () => {
    await migrate(db, { migrationsFolder: "drizzle" });
  }, HOOK_TIMEOUT_MS);
  beforeEach(async () => {
    await db.delete(squadDrafts);
    await db.delete(treasuries);
  }, HOOK_TIMEOUT_MS);
  afterAll(async () => {
    await client.close();
  }, HOOK_TIMEOUT_MS);

  async function seed() {
    const treasury = await treasuryRepo.watch({ address: VAULT, network: "devnet", kind: "squads_vault", multisigAddress: MULTISIG });
    const [rule] = await ruleRepo.add(treasury.id, [{ text: "Keep SOL under 40%", check: allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 40 })), addedBy: "you" }]);
    return { treasury, rule };
  }

  const row = (treasuryId: string, ruleId: string | null, transactionIndex: number) => ({
    treasuryId,
    ruleId,
    multisig: MULTISIG,
    transactionIndex,
    proposalPda: `pda-${transactionIndex}`,
    signature: `sig-${transactionIndex}`,
  });

  it("stores a draft and finds the latest one for a rule", async () => {
    const { treasury, rule } = await seed();
    await drafts.add(row(treasury.id, rule.id, 2));
    await drafts.add(row(treasury.id, rule.id, 5));
    await drafts.add(row(treasury.id, null, 6));
    expect(await drafts.latestForRule(treasury.id, rule.id)).toMatchObject({ transactionIndex: 5, signature: "sig-5", ruleId: rule.id });
    expect(await drafts.listByTreasury(treasury.id)).toHaveLength(3);
  });

  it("has nothing for a rule with no draft", async () => {
    const { treasury, rule } = await seed();
    expect(await drafts.latestForRule(treasury.id, rule.id)).toBeNull();
  });

  it("keeps a draft when its rule is deleted (rule_id becomes null), and drops it with its treasury", async () => {
    const { treasury, rule } = await seed();
    await drafts.add(row(treasury.id, rule.id, 2));
    await ruleRepo.remove(treasury.id, rule.id);
    expect((await drafts.listByTreasury(treasury.id))[0].ruleId).toBeNull();
    await treasuryRepo.remove(VAULT, "devnet");
    expect(await drafts.listByTreasury(treasury.id)).toEqual([]);
  });
});
