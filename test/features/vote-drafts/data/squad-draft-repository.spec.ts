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

  const reservation = (treasuryId: string, ruleId: string | null, transactionIndex: number) => ({
    treasuryId,
    ruleId,
    multisig: MULTISIG,
    transactionIndex,
    proposalPda: `pda-${transactionIndex}`,
  });

  it("finds one draft by id with its treasury (the vote page), and null for an unknown id", async () => {
    const { treasury, rule } = await seed();
    const row = await drafts.reserve(reservation(treasury.id, rule.id, 2));
    expect(await drafts.getWithTreasury(row?.id ?? "")).toEqual({ draft: expect.objectContaining({ id: row?.id, transactionIndex: 2 }), treasury: { id: treasury.id, address: VAULT, network: "devnet", multisigAddress: MULTISIG } });
    expect(await drafts.getWithTreasury("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("reserves a draft as pending, with no signature yet", async () => {
    const { treasury, rule } = await seed();
    const row = await drafts.reserve(reservation(treasury.id, rule.id, 2));
    expect(row).toMatchObject({ status: "pending", signature: null, transactionIndex: 2, proposalPda: "pda-2" });
    expect(await drafts.pendingForRule(treasury.id, rule.id)).toMatchObject({ id: row?.id });
  });

  it("allows one pending draft per rule (unique partial index), even when both reserve at once", async () => {
    const { treasury, rule } = await seed();
    const [a, b] = await Promise.all([drafts.reserve(reservation(treasury.id, rule.id, 2)), drafts.reserve(reservation(treasury.id, rule.id, 2))]);
    expect([a, b].filter((r) => r !== null)).toHaveLength(1);
    expect(await drafts.reserve(reservation(treasury.id, rule.id, 3))).toBeNull();
  });

  it("frees the rule once its draft is submitted or failed", async () => {
    const { treasury, rule } = await seed();
    const first = await drafts.reserve(reservation(treasury.id, rule.id, 2));
    await drafts.markSent(first!.id, "sig-2");
    await drafts.markSubmitted(first!.id);
    const second = await drafts.reserve(reservation(treasury.id, rule.id, 3));
    expect(second).not.toBeNull();
    await drafts.markFailed(second!.id);
    expect(await drafts.reserve(reservation(treasury.id, rule.id, 4))).not.toBeNull();
    expect(await drafts.latestSubmittedForRule(treasury.id, rule.id)).toMatchObject({ transactionIndex: 2, signature: "sig-2", status: "submitted" });
  });

  it("drafts with no rule are never blocked", async () => {
    const { treasury } = await seed();
    expect(await drafts.reserve(reservation(treasury.id, null, 2))).not.toBeNull();
    expect(await drafts.reserve(reservation(treasury.id, null, 3))).not.toBeNull();
  });

  it("keeps a draft when its rule is deleted (rule_id becomes null), and drops it with its treasury", async () => {
    const { treasury, rule } = await seed();
    const row = await drafts.reserve(reservation(treasury.id, rule.id, 2));
    await drafts.markSubmitted(row!.id);
    await ruleRepo.remove(treasury.id, rule.id);
    expect((await drafts.listByTreasury(treasury.id))[0].ruleId).toBeNull();
    await treasuryRepo.remove(VAULT, "devnet");
    expect(await drafts.listByTreasury(treasury.id)).toEqual([]);
  });
});
