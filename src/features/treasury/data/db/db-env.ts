import "server-only";

type Env = Record<string, string | undefined>;

/** The URL embeds the database password: never log it or put it in an error message. Read at use time so dotenv can load first. */
export function readDatabaseUrl(env: Env = process.env): string {
  const url = env.DATABASE_URL?.trim();
  if (!url) throw new Error("DATABASE_URL is not set");
  return url;
}
