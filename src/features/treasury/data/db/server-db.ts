import "server-only";

import { neon, neonConfig } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";

import { readDatabaseHttpEndpoint, readDatabaseUrl } from "./db-env";
import * as schema from "./schema";

/** The app's Drizzle client on Neon (HTTP driver: fits serverless functions). Built per call; the repository takes it injected. */
export function createServerDb() {
  // Local e2e only: the same driver, pointed at a local stand-in for Neon's /sql endpoint.
  const endpoint = readDatabaseHttpEndpoint();
  if (endpoint) neonConfig.fetchEndpoint = endpoint;
  return drizzle(neon(readDatabaseUrl()), { schema });
}
