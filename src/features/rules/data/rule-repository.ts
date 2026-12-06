import { and, asc, eq, exists, gte, inArray, sql } from "drizzle-orm";

import { alerts, rules } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { Rule, RuleDraft } from "../domain/rule";

/** The rules of watched treasuries. Rows go when their treasury goes (on delete cascade). */
export class RuleRepository {
  constructor(private readonly db: TreasuryDb) {}

  /** A treasury's rules, oldest first (rules saved in one batch share a time; their order among themselves is fixed but arbitrary). */
  async listByTreasury(treasuryId: string): Promise<Rule[]> {
    return this.db.select().from(rules).where(eq(rules.treasuryId, treasuryId)).orderBy(asc(rules.createdAt), asc(rules.id));
  }

  /** The rules of several treasuries at once (one query), by treasury id. */
  async listByTreasuries(treasuryIds: string[]): Promise<Map<string, Rule[]>> {
    const byTreasury = new Map<string, Rule[]>(treasuryIds.map((id) => [id, []]));
    if (treasuryIds.length === 0) return byTreasury;
    const rows = await this.db.select().from(rules).where(inArray(rules.treasuryId, treasuryIds)).orderBy(asc(rules.createdAt), asc(rules.id));
    for (const row of rows) byTreasury.get(row.treasuryId)?.push(row);
    return byTreasury;
  }

  /** Adds rules to a treasury in one statement; returns the stored rows. */
  async add(treasuryId: string, drafts: RuleDraft[]): Promise<Rule[]> {
    if (drafts.length === 0) return [];
    return this.db
      .insert(rules)
      .values(drafts.map((d) => ({ treasuryId, text: d.text, check: d.check, addedBy: d.addedBy })))
      .returning();
  }

  /** Turns a rule on or off. Turning on arms it again (armed_at = now, in the same UPDATE), so alerts made before no longer count as its firing. Null when the treasury has no such rule. */
  async setEnabled(treasuryId: string, id: string, enabled: boolean): Promise<Rule | null> {
    const [row] = await this.db
      .update(rules)
      .set(enabled ? { enabled, armedAt: sql`now()` } : { enabled })
      .where(and(eq(rules.id, id), eq(rules.treasuryId, treasuryId)))
      .returning();
    return row ?? null;
  }

  /** Switches a rule off if it is on (one UPDATE ... WHERE enabled). True when this call switched it off. */
  async disable(treasuryId: string, id: string): Promise<boolean> {
    const done = await this.db
      .update(rules)
      .set({ enabled: false })
      .where(and(eq(rules.id, id), eq(rules.treasuryId, treasuryId), eq(rules.enabled, true)))
      .returning({ id: rules.id });
    return done.length > 0;
  }

  /**
   * The treasury's enabled rules that have fired since they were armed: a stored rule_broken alert for the rule, made at
   * or after its armed_at. Alerts from before (a rule fired, was switched off, and turned on again) do not count.
   */
  async firedSinceArmed(treasuryId: string): Promise<Rule[]> {
    return this.db
      .select()
      .from(rules)
      .where(
        and(
          eq(rules.treasuryId, treasuryId),
          eq(rules.enabled, true),
          exists(
            this.db
              .select({ one: sql`1` })
              .from(alerts)
              .where(
                and(
                  eq(alerts.treasuryId, rules.treasuryId),
                  eq(alerts.kind, "rule_broken"),
                  sql`${alerts.facts}->>'ruleId' = ${rules.id}::text`,
                  gte(alerts.createdAt, rules.armedAt),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(rules.createdAt), asc(rules.id));
  }

  /** Deletes a rule. Returns whether one was removed. */
  async remove(treasuryId: string, id: string): Promise<boolean> {
    const removed = await this.db
      .delete(rules)
      .where(and(eq(rules.id, id), eq(rules.treasuryId, treasuryId)))
      .returning({ id: rules.id });
    return removed.length > 0;
  }
}
