import "server-only";

import { createServerDb } from "@/features/treasury/data/db/server-db";

import { ModelSettingsRepository } from "../data/model-settings-repository";
import { createModelHealth } from "./model-health";
import { createModelSettingsCache } from "./model-settings-cache";

/** The settings table on the real database. The client is made inside each call, so a missing DATABASE_URL is a failed read like any other. */
export const modelSettingsRepository = () => new ModelSettingsRepository(createServerDb());

/** This process's copy of the settings rows (web, bot and watch each have their own, refreshed every 30 s). */
export const modelSettingsCache = createModelSettingsCache({
  list: async () => modelSettingsRepository().list(),
  now: Date.now,
});

export const modelHealth = createModelHealth({
  store: {
    recordError: async (role, message, at) => modelSettingsRepository().recordError(role, message, at),
    clearError: async (role) => modelSettingsRepository().clearError(role),
  },
  cache: modelSettingsCache,
  now: Date.now,
});
