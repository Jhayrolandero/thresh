import "server-only";

type Env = Record<string, string | undefined>;

/** The URL embeds the database password: never log it or put it in an error message. Read at use time so dotenv can load first. */
export function readDatabaseUrl(env: Env = process.env): string {
  const url = env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}

/**
 * DATABASE_HTTP_ENDPOINT: an http(s) URL the Neon driver sends its queries to instead of Neon's own /sql
 * endpoint. Only the local e2e sets it (its in-process Postgres behind a Neon-style shim); undefined everywhere else.
 */
export function readDatabaseHttpEndpoint(env: Env = process.env): string | undefined {
  const value = env.DATABASE_HTTP_ENDPOINT?.trim();
  return value && /^https?:\/\//.test(value) ? value : undefined;
}
