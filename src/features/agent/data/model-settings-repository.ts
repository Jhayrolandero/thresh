import { and, eq, isNotNull } from "drizzle-orm";

import { aiModelSettings } from "@/features/treasury/data/db/schema";
import type { TreasuryDb } from "@/features/treasury/data/db/treasury-repository";

import type { ModelSettingsRow } from "../domain/model-settings";
import type { ModelRole } from "../domain/model-role";

/** ai_model_settings: the ops switch's rows (at most one per role). */
export class ModelSettingsRepository {
  constructor(private readonly db: TreasuryDb) {}

  async list(): Promise<ModelSettingsRow[]> {
    return this.db.select().from(aiModelSettings);
  }

  /** Sets the override; the old model's last error is cleared with it, since it would mislead. */
  async save(role: ModelRole, provider: string, model: string, updatedBy: string, now: Date): Promise<void> {
    await this.upsert(role, { provider, model, updatedBy, updatedAt: now, lastError: null, lastErrorAt: null });
  }

  /** "Reset to .env": no override any more (the row stays, so it records who did it). */
  async reset(role: ModelRole, updatedBy: string, now: Date): Promise<void> {
    await this.upsert(role, { provider: null, model: null, updatedBy, updatedAt: now, lastError: null, lastErrorAt: null });
  }

  /** Notes a failed call. Makes the row when the role has none yet (it follows .env), without touching an override. */
  async recordError(role: ModelRole, message: string, at: Date): Promise<void> {
    await this.upsert(role, { lastError: message, lastErrorAt: at });
  }

  /** Clears the note only if there is one: a success never writes to a clean row. */
  async clearError(role: ModelRole): Promise<void> {
    await this.db
      .update(aiModelSettings)
      .set({ lastError: null, lastErrorAt: null })
      .where(and(eq(aiModelSettings.role, role), isNotNull(aiModelSettings.lastError)));
  }

  private async upsert(role: ModelRole, values: Partial<typeof aiModelSettings.$inferInsert>): Promise<void> {
    await this.db
      .insert(aiModelSettings)
      .values({ role, ...values })
      .onConflictDoUpdate({ target: aiModelSettings.role, set: values });
  }
}
