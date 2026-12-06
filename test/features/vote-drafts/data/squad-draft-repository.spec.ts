import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { eq } from "drizzle-orm";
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

  /** A row Thresh's old on-chain drafting would have written (or a member's create settled into): inserted directly, as the app no longer reserves one. */
  const insertRow = async (treasuryId: string, ruleId: string | null, transactionIndex: number, status: "pending" | "submitted" | "failed", signature: string | null = null) =>
    (await db.insert(squadDrafts).values({ treasuryId, ruleId, multisig: MULTISIG, transactionIndex, proposalPda: `pda-${transactionIndex}`, status, signature }).returning())[0];

  it("finds one draft by id with its treasury (the vote page), and null for an unknown id", async () => {
    const { treasury, rule } = await seed();
    const row = await insertRow(treasury.id, rule.id, 2, "submitted", "sig-2");
    expect(await drafts.getWithTreasury(row.id)).toEqual({ draft: expect.objectContaining({ id: row.id, transactionIndex: 2 }), treasury: { id: treasury.id, address: VAULT, network: "devnet", multisigAddress: MULTISIG } });
    expect(await drafts.getWithTreasury("00000000-0000-4000-8000-000000000000")).toBeNull();
  });

  it("finds the rule's pending row", async () => {
    const { treasury, rule } = await seed();
    const row = await insertRow(treasury.id, rule.id, 2, "pending");
    expect(await drafts.pendingForRule(treasury.id, rule.id)).toMatchObject({ id: row.id, status: "pending", signature: null, transactionIndex: 2, proposalPda: "pda-2" });
  });

  it("allows one pending row per rule (unique partial index), even when both are written at once", async () => {
    const { treasury, rule } = await seed();
    const written = await Promise.allSettled([insertRow(treasury.id, rule.id, 2, "pending"), insertRow(treasury.id, rule.id, 2, "pending")]);
    expect(written.filter((w) => w.status === "fulfilled")).toHaveLength(1);
    await expect(insertRow(treasury.id, rule.id, 3, "pending")).rejects.toThrow();
  });

  it("frees the rule once its pending row is submitted or failed", async () => {
    const { treasury, rule } = await seed();
    const first = await insertRow(treasury.id, rule.id, 2, "pending", "sig-2");
    await db.update(squadDrafts).set({ status: "submitted" }).where(eq(squadDrafts.id, first.id));
    const second = await insertRow(treasury.id, rule.id, 3, "pending");
    await drafts.markFailed(second.id);
    expect(await insertRow(treasury.id, rule.id, 4, "pending")).toBeDefined();
    expect(await drafts.latestSubmittedForRule(treasury.id, rule.id)).toMatchObject({ transactionIndex: 2, signature: "sig-2", status: "submitted" });
  });

  it("markSubmitted turns an old pending row into the rule's latest submitted draft", async () => {
    const { treasury, rule } = await seed();
    const row = await insertRow(treasury.id, rule.id, 2, "pending", "sig-2");
    await drafts.markSubmitted(row.id);
    expect(await drafts.pendingForRule(treasury.id, rule.id)).toBeNull();
    expect(await drafts.latestSubmittedForRule(treasury.id, rule.id)).toMatchObject({ id: row.id, status: "submitted", transactionIndex: 2 });
  });

  it("rows with no rule are never blocked", async () => {
    const { treasury } = await seed();
    expect(await insertRow(treasury.id, null, 2, "pending")).toBeDefined();
    expect(await insertRow(treasury.id, null, 3, "pending")).toBeDefined();
  });

  it("keeps a draft when its rule is deleted (rule_id becomes null), and drops it with its treasury", async () => {
    const { treasury, rule } = await seed();
    await insertRow(treasury.id, rule.id, 2, "submitted");
    await ruleRepo.remove(treasury.id, rule.id);
    expect((await drafts.listByTreasury(treasury.id))[0].ruleId).toBeNull();
    await treasuryRepo.remove(VAULT, "devnet");
    expect(await drafts.listByTreasury(treasury.id)).toEqual([]);
  });

  const details = {
    ruleText: "Keep SOL under 40%",
    now: "SOL 55%",
    sell: { mint: "11111111111111111111111111111111", symbol: "SOL", decimals: 9, amountRaw: "2294766" },
    buy: { mint: "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v", symbol: "USDC", decimals: 6, amountRaw: "137424" },
    memo: "Thresh draft: ...",
    quotedAt: 1_765_000_000_000,
  };

  it("stores a suggestion with no transaction index (the real migration), one open per rule; drafts' reads leave it out", async () => {
    const { treasury, rule } = await seed();
    const [a, b] = await Promise.all([
      drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details }),
      drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details }),
    ]);
    const saved = [a, b].filter((r) => r !== null);
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ status: "suggested", transactionIndex: null, proposalPda: null, suggestion: details, createdBy: null, prepared: null });
    expect(await drafts.openSuggestionForRule(treasury.id, rule.id)).toMatchObject({ id: saved[0]!.id });
    expect(await drafts.getSuggestion(saved[0]!.id)).toMatchObject({ suggestion: { id: saved[0]!.id }, treasury: { address: VAULT } });
    expect(await drafts.getWithTreasury(saved[0]!.id)).toBeNull();
    expect(await drafts.listByTreasury(treasury.id)).toEqual([]);
    expect(await drafts.latestSubmittedForRule(treasury.id, rule.id)).toBeNull();
  });

  it("closes the open suggestions of rules that recovered; the next break can suggest again", async () => {
    const { treasury, rule } = await seed();
    const first = await drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details });
    expect(await drafts.closeSuggestions(treasury.id, [rule.id])).toBe(1);
    expect(await drafts.openSuggestionForRule(treasury.id, rule.id)).toBeNull();
    expect(await drafts.getSuggestion(first!.id)).toMatchObject({ suggestion: { status: "closed" } });
    expect(await drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details })).not.toBeNull();
  });

  it("a member's create: claimed once (suggested -> pending with the index and the signed transaction's signature), then submitted as a draft created by the member", async () => {
    const { treasury, rule } = await seed();
    const row = await drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details });
    const prepared = { member: "member", transactionIndex: 7, transaction: "tx", expiresAt: 1 };
    await drafts.savePrepared(row!.id, prepared);
    expect((await drafts.getSuggestion(row!.id))?.suggestion.prepared).toEqual(prepared);
    const claim = { transactionIndex: 7, proposalPda: "pda-7", createdBy: "member", signature: "sig-7" };
    const [x, y] = await Promise.all([drafts.claimForCreate(row!.id, claim), drafts.claimForCreate(row!.id, claim)]);
    expect([x, y].filter((r) => r !== null)).toHaveLength(1);
    // The signature is saved with the claim, before anything is sent.
    expect(await drafts.pendingForRule(treasury.id, rule.id)).toMatchObject({ id: row!.id, createdBy: "member", transactionIndex: 7, signature: "sig-7", prepared });
    expect(await drafts.markCreateSubmitted(row!.id, "sig-7")).toBe("applied");
    expect(await drafts.getWithTreasury(row!.id)).toMatchObject({ draft: { status: "submitted", transactionIndex: 7, signature: "sig-7", createdBy: "member", prepared: null, suggestion: details } });
    expect(await drafts.getSuggestion(row!.id)).toBeNull();
  });

  it("a member's create that never landed is the rule's suggestion again", async () => {
    const { treasury, rule } = await seed();
    const row = await drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details });
    await drafts.claimForCreate(row!.id, { transactionIndex: 7, proposalPda: "pda-7", createdBy: "member", signature: "sig-7" });
    expect(await drafts.backToSuggested(row!.id, "sig-7")).toBe("applied");
    expect(await drafts.openSuggestionForRule(treasury.id, rule.id)).toMatchObject({ id: row!.id, transactionIndex: null, proposalPda: null, createdBy: null, signature: null });
    // Settling the same attempt again writes nothing.
    expect(await drafts.backToSuggested(row!.id, "sig-7")).toBe("superseded");
    expect(await drafts.markCreateSubmitted(row!.id, "sig-7")).toBe("superseded");
  });

  it("a late settle of a failed attempt never touches the retry: A claimed -> A fails -> B claimed -> A's reset and submit are no-ops -> B settles as submitted", async () => {
    const { treasury, rule } = await seed();
    const row = await drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details });
    const attempt = (signature: string) => ({ transactionIndex: 7, proposalPda: "pda-7", createdBy: "member", signature });
    expect(await drafts.claimForCreate(row!.id, attempt("sig-A"))).not.toBeNull();
    expect(await drafts.backToSuggested(row!.id, "sig-A")).toBe("applied");
    expect(await drafts.claimForCreate(row!.id, attempt("sig-B"))).not.toBeNull();
    // A settle (or submit's failure path) that read A's attempt before B was claimed lands now.
    expect(await drafts.backToSuggested(row!.id, "sig-A")).toBe("superseded");
    expect(await drafts.markCreateSubmitted(row!.id, "sig-A")).toBe("superseded");
    expect(await drafts.pendingForRule(treasury.id, rule.id)).toMatchObject({ id: row!.id, status: "pending", signature: "sig-B", createdBy: "member" });
    expect(await drafts.markCreateSubmitted(row!.id, "sig-B")).toBe("applied");
    expect(await drafts.getWithTreasury(row!.id)).toMatchObject({ draft: { status: "submitted", signature: "sig-B" } });
  });

  it("a suggestion whose rule is deleted drops out (rule_id becomes null); the treasury's other suggestions still list", async () => {
    const { treasury, rule } = await seed();
    const [other] = await ruleRepo.add(treasury.id, [{ text: "Keep USDC over 10%", check: allOf(metric({ signal: "coin_share", coin: "SOL", op: "<", threshold: 50 })), addedBy: "you" }]);
    const gone = await drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details });
    const kept = await drafts.suggest({ treasuryId: treasury.id, ruleId: other.id, multisig: MULTISIG, suggestion: details });
    await ruleRepo.remove(treasury.id, rule.id);
    expect((await drafts.openSuggestions(treasury.id)).map((s) => s.id)).toEqual([kept!.id]);
    expect(await drafts.getSuggestion(gone!.id)).toBeNull();
    expect(await drafts.getSuggestion(kept!.id)).not.toBeNull();
  });

  it("a claim is refused while another pending row for the rule is in flight (one in flight per rule)", async () => {
    const { treasury, rule } = await seed();
    const row = await drafts.suggest({ treasuryId: treasury.id, ruleId: rule.id, multisig: MULTISIG, suggestion: details });
    await insertRow(treasury.id, rule.id, 2, "pending");
    expect(await drafts.claimForCreate(row!.id, { transactionIndex: 3, proposalPda: "pda-3", createdBy: "member", signature: "sig-3" })).toBeNull();
  });
});
