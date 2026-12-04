import "server-only";

import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";

import { readDatabaseUrl } from "./db-env";
import * as schema from "./schema";

/** The app's Drizzle client on Neon (HTTP driver: fits serverless functions). Built per call; the repository takes it injected. */
export function createServerDb() {
  return drizzle(neon(readDatabaseUrl()), { schema });
}
