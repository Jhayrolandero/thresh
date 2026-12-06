import { and, asc, eq, exists, inArray, sql } from "drizzle-orm";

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

  /**
   * Switches off, among the given rules of the treasury, each one that is on and has fired under the arm it is on now;
   * returns the ids it switched off. One UPDATE whose WHERE holds the whole condition, so the row is checked as it is when
   * it is written: a rule turned on again (a new armed_at) after the caller chose these ids, or after the tick read it, is
   * left on. Neon's HTTP driver has no interactive transactions, so a read here and a write after it could undo that.
   */
  async switchOffFired(treasuryId: string, ids: readonly string[]): Promise<string[]> {
    if (ids.length === 0) return [];
    const done = await this.db
      .update(rules)
      .set({ enabled: false })
      .where(and(eq(rules.treasuryId, treasuryId), inArray(rules.id, [...ids]), eq(rules.enabled, true), this.firedUnderArm()))
      .returning({ id: rules.id });
    return done.map((r) => r.id);
  }

  /**
   * A rule has fired under the arm it is on: a stored rule_broken alert for it whose facts.armedAt is the row's armed_at,
   * to the millisecond (the tick writes rules.armed_at as JS reads it, toISOString; Postgres keeps microseconds, and both
   * sides drop them). Matched by identity, not by time, so an alert of an earlier arm never counts, nor one written for the
   * arm before after the rule was turned on again. Alerts with no armedAt (from before this field) never count.
   */
  private firedUnderArm() {
    return exists(
      this.db
        .select({ one: sql`1` })
        .from(alerts)
        .where(
          and(
            eq(alerts.treasuryId, rules.treasuryId),
            eq(alerts.kind, "rule_broken"),
            sql`${alerts.facts}->>'ruleId' = ${rules.id}::text`,
            sql`${alerts.facts}->>'armedAt' = to_char(date_trunc('milliseconds', ${rules.armedAt}) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
          ),
        ),
    );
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
